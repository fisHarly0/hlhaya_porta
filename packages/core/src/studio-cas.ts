import { createHash, randomUUID } from 'node:crypto';
import { mkdir, lstat, open, realpath, link, unlink } from 'node:fs/promises';
import path from 'node:path';
import { inspectStudioAsset } from '@hlhaya-porta/media-channels';
import { ApiFault } from './store.js';
export const mediaLimit = 24 * 1024 * 1024;
export const sha256 = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
export function mediaAssert(ok: unknown, code: string, status = 409): asserts ok {
  if (!ok) throw new ApiFault(status, code);
}

export class StudioCas {
  private constructor(
    readonly root: string,
    private dev: bigint,
    private ino: bigint,
  ) {}
  static async open(root: string) {
    const dir = path.resolve(root);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const actual = await realpath(dir),
      info = await lstat(dir, { bigint: true });
    mediaAssert(
      !path.relative(dir, actual) && info.isDirectory() && !info.isSymbolicLink(),
      'MEDIA_ROOT_REDIRECTED',
    );
    return new StudioCas(actual, info.dev, info.ino);
  }
  private async verify() {
    const s = await lstat(this.root, { bigint: true });
    mediaAssert(
      s.isDirectory() &&
        !s.isSymbolicLink() &&
        s.dev === this.dev &&
        s.ino === this.ino &&
        !path.relative(this.root, await realpath(this.root)),
      'MEDIA_ROOT_CHANGED',
    );
  }
  async read(hash: string) {
    mediaAssert(/^[a-f0-9]{64}$/.test(hash), 'INVALID_ASSET_HASH', 400);
    await this.verify();
    const file = path.join(this.root, hash),
      before = await lstat(file, { bigint: true });
    mediaAssert(
      before.isFile() &&
        !before.isSymbolicLink() &&
        !path.relative(file, await realpath(file)) &&
        before.size <= BigInt(mediaLimit),
      'UNSAFE_CAS_OBJECT',
    );
    const fd = await open(file, 'r');
    try {
      const s = await fd.stat({ bigint: true });
      mediaAssert(
        s.dev === before.dev && s.ino === before.ino && s.size === before.size,
        'MEDIA_BYTES_CHANGED',
      );
      const b = Buffer.alloc(Number(s.size));
      let offset = 0;
      while (offset < b.length) {
        const { bytesRead } = await fd.read(b, offset, b.length - offset, offset);
        mediaAssert(bytesRead > 0, 'MEDIA_BYTES_CHANGED');
        offset += bytesRead;
      }
      mediaAssert(sha256(b) === hash, 'ASSET_HASH_MISMATCH');
      return b;
    } finally {
      await fd.close();
    }
  }
  async put(bytes: Buffer, kind: 'image' | 'video' | 'audio', declared?: string) {
    const { mimeType: type, sha256: hash } = inspectStudioAsset(bytes, kind, declared);
    await this.verify();
    const staging = path.join(this.root, '.pending-' + randomUUID()),
      fd = await open(staging, 'wx', 0o600);
    try {
      try {
        await fd.writeFile(bytes);
        await fd.sync();
      } finally {
        await fd.close();
      }
      await this.verify();
      try {
        await link(staging, path.join(this.root, hash));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
      await this.read(hash);
      return {
        sha256: hash,
        mimeType: type,
        byteLength: bytes.length,
        kind,
      };
    } finally {
      await unlink(staging);
    }
  }
}
