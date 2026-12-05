import { crc32 } from 'node:zlib';
import { hashBytes, MediaFault, requireMedia } from './wire.js';
import type { StudioOutputAsset } from './studio-types.js';

export const assetLimit = 24 * 1024 * 1024;
export const referenceLimit = 24 * 1024 * 1024;
const sig = Buffer.from('89504e470d0a1a0a', 'hex');

function png(b: Buffer) {
  let pos = 8,
    width = 0,
    height = 0,
    data = false,
    done = false;
  while (pos + 12 <= b.length) {
    const n = b.readUInt32BE(pos),
      name = b.toString('ascii', pos + 4, pos + 8),
      begin = pos + 8,
      end = begin + n;
    requireMedia(end + 4 <= b.length && crc32(b.subarray(pos + 4, end)) === b.readUInt32BE(end), 'INVALID_PNG');
    if (pos === 8) {
      requireMedia(name === 'IHDR' && n === 13, 'INVALID_PNG');
      width = b.readUInt32BE(begin);
      height = b.readUInt32BE(begin + 4);
    }
    if (name === 'IDAT' && n) data = true;
    pos = end + 4;
    if (name === 'IEND') {
      done = n === 0 && pos === b.length;
      break;
    }
  }
  requireMedia(done && data && width > 0 && height > 0 && width * height <= 100_000_000, 'INVALID_PNG');
  return { kind: 'image' as const, mimeType: 'image/png', width, height };
}
export function hasPngAlpha(bytes: Buffer) {
  if (!bytes.subarray(0, 8).equals(sig)) return false;
  if (bytes[25] === 4 || bytes[25] === 6) return true;
  for (let p = 8; p + 12 <= bytes.length; ) {
    const size = bytes.readUInt32BE(p),
      name = bytes.toString('ascii', p + 4, p + 8);
    if (name === 'tRNS') return size > 0;
    if (name === 'IDAT') break;
    p += size + 12;
  }
  return false;
}
function jpeg(b: Buffer) {
  requireMedia(b.length >= 8 && b.readUInt16BE(b.length - 2) === 0xffd9, 'INVALID_JPEG');
  let p = 2;
  while (p + 4 <= b.length && b[p] === 0xff) {
    while (b[p] === 0xff) p++;
    const marker = b[p++]!,
      n = p + 2 <= b.length ? b.readUInt16BE(p) : 0;
    if (marker === 0xda || marker === 0xd9) break;
    requireMedia(n >= 2 && p + n <= b.length, 'INVALID_JPEG');
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      requireMedia(n >= 8, 'INVALID_JPEG');
      const height = b.readUInt16BE(p + 3),
        width = b.readUInt16BE(p + 5);
      requireMedia(width > 0 && height > 0 && width * height <= 100_000_000, 'INVALID_JPEG');
      return { kind: 'image' as const, mimeType: 'image/jpeg', width, height };
    }
    p += n;
  }
  throw new MediaFault('INVALID_JPEG');
}
function webp(b: Buffer) {
  const name = b.toString('ascii', 12, 16);
  let width = 0,
    height = 0;
  requireMedia(b.length >= 30 && b.readUInt32LE(4) + 8 === b.length, 'INVALID_WEBP');
  if (name === 'VP8X') {
    width = b.readUIntLE(24, 3) + 1;
    height = b.readUIntLE(27, 3) + 1;
  }
  if (name === 'VP8 ' && b.readUIntLE(23, 3) === 0x2a019d) {
    width = b.readUInt16LE(26) & 0x3fff;
    height = b.readUInt16LE(28) & 0x3fff;
  }
  if (name === 'VP8L' && b[20] === 0x2f) {
    const v = b.readUInt32LE(21);
    width = 1 + (v & 0x3fff);
    height = 1 + ((v >>> 14) & 0x3fff);
  }
  requireMedia(width > 0 && height > 0 && width * height <= 100_000_000, 'INVALID_WEBP');
  return { kind: 'image' as const, mimeType: 'image/webp', width, height };
}
function avi(b: Buffer) {
  requireMedia(
    b.length >= 88 &&
      b.readUInt32LE(4) + 8 === b.length &&
      b.toString('ascii', 12, 16) === 'LIST' &&
      b.toString('ascii', 20, 28) === 'hdrlavih' &&
      b.readUInt32LE(28) >= 56,
    'INVALID_AVI',
  );
  const width = b.readUInt32LE(64),
    height = b.readUInt32LE(68),
    durationSec = (b.readUInt32LE(32) * b.readUInt32LE(48)) / 1e6;
  requireMedia(width > 0 && height > 0 && durationSec > 0 && b.includes(Buffer.from('movi')), 'INVALID_AVI');
  return { kind: 'video' as const, mimeType: 'video/x-msvideo', width, height, durationSec };
}
// ISO base media files carry an authoritative timescale in the movie header. Walk box boundaries, not arbitrary tags in payload.
function mp4(b: Buffer) {
  const boxes = (start: number, end: number) => {
    const found = new Map<string, [number, number]>();
    for (let p = start; p < end; ) {
      requireMedia(p + 8 <= end, 'INVALID_MP4');
      const type = b.toString('ascii', p + 4, p + 8);
      let n = b.readUInt32BE(p),
        header = 8;
      if (n === 1) {
        requireMedia(p + 16 <= end, 'INVALID_MP4');
        n = Number(b.readBigUInt64BE(p + 8));
        header = 16;
      }
      if (n === 0) n = end - p;
      requireMedia(Number.isSafeInteger(n) && n >= header && p + n <= end, 'INVALID_MP4');
      if (!found.has(type)) found.set(type, [p + header, p + n]);
      p += n;
    }
    return found;
  };
  const top = boxes(0, b.length),
    moov = top.get('moov'),
    mdat = top.get('mdat');
  requireMedia(moov && mdat && mdat[1] > mdat[0], 'INVALID_MP4');
  const movie = boxes(...moov).get('mvhd');
  requireMedia(movie, 'INVALID_MP4');
  const [p, end] = movie,
    v = b[p],
    clock = p + (v === 1 ? 20 : 12);
  requireMedia((v === 0 || v === 1) && clock + (v === 1 ? 12 : 8) <= end, 'INVALID_MP4');
  const scale = b.readUInt32BE(clock),
    duration = v === 1 ? Number(b.readBigUInt64BE(clock + 4)) : b.readUInt32BE(clock + 4);
  requireMedia(scale > 0, 'INVALID_MP4');
  return {
    kind: 'video' as const,
    mimeType: 'video/mp4',
    ...(duration > 0 ? { durationSec: duration / scale } : {}),
  };
}
function wav(b: Buffer) {
  requireMedia(
    b.length >= 44 && b.includes(Buffer.from('fmt ')) && b.includes(Buffer.from('data')),
    'INVALID_WAV',
  );
  return { kind: 'audio' as const, mimeType: 'audio/wav' };
}
function mp3(b: Buffer) {
  requireMedia(b.length >= 16, 'INVALID_MP3');
  return { kind: 'audio' as const, mimeType: 'audio/mpeg' };
}
function ogg(b: Buffer) {
  requireMedia(b.length >= 28 && b.toString('ascii', 0, 4) === 'OggS', 'INVALID_OGG');
  return { kind: 'audio' as const, mimeType: 'audio/ogg' };
}
export function inspectAsset(
  bytes: Uint8Array,
  expected: 'image' | 'video' | 'audio',
  declared?: string,
): StudioOutputAsset {
  requireMedia(
    bytes instanceof Uint8Array && bytes.length >= 12 && bytes.length <= assetLimit,
    'INVALID_ASSET_SIZE',
  );
  const b = Buffer.from(bytes);
  const riff = b.toString('ascii', 0, 4) === 'RIFF',
    kind = b.toString('ascii', 8, 12);
  const item = b.subarray(0, 8).equals(sig)
    ? png(b)
    : b.readUInt16BE(0) === 0xffd8
      ? jpeg(b)
      : riff && kind === 'WEBP'
        ? webp(b)
        : riff && kind === 'AVI '
          ? avi(b)
          : riff && kind === 'WAVE'
            ? wav(b)
            : b.toString('ascii', 4, 8) === 'ftyp'
              ? mp4(b)
              : b.toString('ascii', 0, 4) === 'OggS'
                ? ogg(b)
                : b.toString('ascii', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0)
                  ? mp3(b)
                  : null;
  requireMedia(item && item.kind === expected, 'INVALID_ASSET_FORMAT');
  const mime = declared?.split(';')[0]?.trim().toLowerCase();
  requireMedia(
    !mime ||
      mime === 'application/octet-stream' ||
      mime === item.mimeType ||
      (mime === 'video/avi' && item.mimeType === 'video/x-msvideo') ||
      ((mime === 'audio/x-wav' || mime === 'audio/wave') && item.mimeType === 'audio/wav'),
    'ASSET_MIME_MISMATCH',
  );
  return { ...item, sha256: hashBytes(b), bytes: b };
}
