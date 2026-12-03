import { crc32, deflateSync } from 'node:zlib';
export function imageBytes(width, height, color) {
  const chunk = (tag, data) => {
    const name = Buffer.from(tag),
      len = Buffer.alloc(4),
      sum = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(data, crc32(name)));
    return Buffer.concat([len, name, data, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const row = Buffer.alloc(1 + width * 3);
  for (let p = 1; p < row.length; p += 3) color.copy(row, p, 0, 3);
  const raw = Buffer.alloc(row.length * height);
  for (let n = 0; n < height; n++) row.copy(raw, n * row.length);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
export function videoBytes(durationSec, color) {
  // 原创 2×2 BGR24 无声动画，每秒一帧；AVI 的时基与提交所选秒数一致。
  const four = (s) => Buffer.from(s, 'ascii');
  const chunk = (tag, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32LE(data.length);
    return Buffer.concat([four(tag), length, data, Buffer.alloc(data.length % 2)]);
  };
  const list = (type, ...chunks) => chunk('LIST', Buffer.concat([four(type), ...chunks]));
  const avih = Buffer.alloc(56);
  for (const [off, v] of [
    [0, 1000000],
    [4, 16],
    [12, 0x10],
    [16, durationSec],
    [24, 1],
    [28, 16],
    [32, 2],
    [36, 2],
  ])
    avih.writeUInt32LE(v, off);
  const stream = Buffer.alloc(56);
  four('vidsDIB ').copy(stream);
  for (const [off, v] of [
    [20, 1],
    [24, 1],
    [32, durationSec],
    [36, 16],
    [40, 0xffffffff],
  ])
    stream.writeUInt32LE(v, off);
  stream.writeUInt16LE(2, 52);
  stream.writeUInt16LE(2, 54);
  const format = Buffer.alloc(40);
  for (const [off, v] of [
    [0, 40],
    [4, 2],
    [8, 2],
    [20, 16],
  ])
    format.writeUInt32LE(v, off);
  format.writeUInt16LE(1, 12);
  format.writeUInt16LE(24, 14);
  const headers = list(
    'hdrl',
    chunk('avih', avih),
    list('strl', chunk('strh', stream), chunk('strf', format)),
  );
  const frames = [],
    index = Buffer.alloc(16 * durationSec);
  let offset = 4;
  for (let n = 0; n < durationSec; n++) {
    const pixels = Buffer.alloc(16);
    for (const p of [0, 3, 8, 11]) {
      color.copy(pixels, p, 0, 3);
      pixels[p] = (pixels[p] + n * 17) % 256;
    }
    const frame = chunk('00db', pixels);
    frames.push(frame);
    four('00db').copy(index, n * 16);
    index.writeUInt32LE(0x10, n * 16 + 4);
    index.writeUInt32LE(offset, n * 16 + 8);
    index.writeUInt32LE(16, n * 16 + 12);
    offset += frame.length;
  }
  return chunk('RIFF', Buffer.concat([four('AVI '), headers, list('movi', ...frames), chunk('idx1', index)]));
}
