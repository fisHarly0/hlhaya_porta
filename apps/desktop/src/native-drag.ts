import type { WebContents } from 'electron';
import { copyFile, lstat, mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';

function extForMime(mimeType: string): string {
  switch (mimeType) {
    case 'image/png':
      return '.png';
    case 'image/jpeg':
      return '.jpg';
    case 'image/webp':
      return '.webp';
    case 'video/mp4':
      return '.mp4';
    case 'video/webm':
      return '.webm';
    case 'video/x-msvideo':
      return '.avi';
    case 'audio/wav':
    case 'audio/x-wav':
      return '.wav';
    case 'audio/mpeg':
      return '.mp3';
    case 'audio/ogg':
      return '.ogg';
    default:
      return '.bin';
  }
}

export async function verifyCasAssetPath(casRoot: string, sha256: string): Promise<string> {
  if (!/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error('UNSAFE_DRAG_PATH');
  }
  const rootStat = await lstat(casRoot).catch(() => null);
  if (!rootStat || !rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw new Error('UNSAFE_DRAG_PATH');
  }
  const realRoot = await realpath(casRoot);
  const candidate = path.join(realRoot, sha256);
  const fileStat = await lstat(candidate).catch(() => null);
  if (!fileStat || !fileStat.isFile() || fileStat.isSymbolicLink()) {
    throw new Error('UNSAFE_DRAG_PATH');
  }
  const realFile = await realpath(candidate);
  const rel = path.relative(realRoot, realFile);
  if (!rel || rel !== sha256 || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('UNSAFE_DRAG_PATH');
  }
  return realFile;
}

export async function stageExportableDragFile(
  casRoot: string,
  stagingDir: string,
  asset: { id: string; sha256: string; mimeType: string },
): Promise<string> {
  const verifiedSource = await verifyCasAssetPath(casRoot, asset.sha256);
  await mkdir(stagingDir, { recursive: true, mode: 0o700 });
  const stStat = await lstat(stagingDir);
  if (!stStat.isDirectory() || stStat.isSymbolicLink()) {
    throw new Error('UNSAFE_DRAG_PATH');
  }
  const realStaging = await realpath(stagingDir);
  const ext = extForMime(asset.mimeType);
  const outName = `porta-${asset.sha256.slice(0, 16)}${ext}`;
  const dest = path.join(realStaging, outName);
  const existing = await lstat(dest).catch(() => null);
  if (existing) {
    if (existing.isSymbolicLink() || !existing.isFile()) throw new Error('UNSAFE_DRAG_PATH');
  } else {
    await copyFile(verifiedSource, dest);
  }
  return dest;
}

const FALLBACK_ICON_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAQAAAC1+jfqAAAAEElEQVR42mNk+M+AFzD8BwB9vwP9j72lAAAAAElFTkSuQmCC';

export async function handleNativeAssetDrag(
  sender: WebContents,
  casRoot: string,
  stagingDir: string,
  asset: { id: string; sha256: string; mimeType: string },
): Promise<{ started: boolean; filePath: string }> {
  const { nativeImage } = await import('electron');
  const filePath = await stageExportableDragFile(casRoot, stagingDir, asset);
  let icon = asset.mimeType.startsWith('image/')
    ? nativeImage.createFromPath(filePath).resize({ width: 64, height: 64 })
    : nativeImage.createEmpty();
  if (icon.isEmpty()) {
    icon = nativeImage.createFromBuffer(Buffer.from(FALLBACK_ICON_PNG_B64, 'base64'));
  }
  if (!process.env.PORTA_INTEGRATION) {
    setImmediate(() => {
      try {
        if (!sender.isDestroyed()) {
          sender.startDrag({ file: filePath, icon });
        }
      } catch {
        // 忽略窗口关闭瞬间的原生拖拽取消异常
      }
    });
  }
  return { started: true, filePath };
}
