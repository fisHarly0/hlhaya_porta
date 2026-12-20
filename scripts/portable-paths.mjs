import { existsSync, mkdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(fileURLToPath(new URL('../', import.meta.url)));

export function resolveBuildRoot(repoRoot = REPO_ROOT) {
  const explicit = process.env.HLHAYA_PORTA_BUILD_ROOT?.trim();
  if (explicit) return path.resolve(explicit);
  return path.join(path.resolve(repoRoot), 'build');
}

export function resolveCacheRoot(repoRoot = REPO_ROOT) {
  const explicit = process.env.HLHAYA_PORTA_CACHE_ROOT?.trim();
  if (explicit) return path.resolve(explicit);
  return path.join(path.resolve(repoRoot), '.cache');
}

export function resolveTestRoot(sub = 'tests', repoRoot = REPO_ROOT) {
  const explicit = process.env.HLHAYA_PORTA_TEST_ROOT?.trim();
  const dir = explicit
    ? (sub === 'tests' ? path.resolve(explicit) : path.join(path.resolve(explicit), sub))
    : path.join(resolveCacheRoot(repoRoot), sub);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function resolveToolExecutable(envKeys, binaryNames) {
  for (const key of envKeys) {
    const raw = process.env[key]?.trim();
    if (!raw) continue;
    if (existsSync(raw)) return path.resolve(raw);
    for (const name of binaryNames) {
      const nested = path.join(raw, name);
      if (existsSync(nested)) return path.resolve(nested);
      const nestedBin = path.join(raw, 'bin', name);
      if (existsSync(nestedBin)) return path.resolve(nestedBin);
    }
  }
  const pathEnv = process.env.PATH || process.env.Path || '';
  for (const entry of pathEnv.split(path.delimiter).filter(Boolean)) {
    for (const name of binaryNames) {
      const candidate = path.join(entry, name);
      if (existsSync(candidate)) return path.resolve(candidate);
    }
  }
  return null;
}

export function resolveFfmpegExecutable(repoRoot = REPO_ROOT) {
  const names = process.platform === 'win32' ? ['ffmpeg.exe'] : ['ffmpeg'];
  const fromEnv = resolveToolExecutable(['HLHAYA_PORTA_FFMPEG_DIR', 'FFMPEG_PATH'], names);
  if (fromEnv) return fromEnv;
  const cached = path.join(
    resolveCacheRoot(repoRoot),
    'release-tools',
    'portable-ffmpeg',
    'bin',
    names[0],
  );
  if (existsSync(cached)) return cached;
  return null;
}

export function resolveAociExecutable() {
  const names = process.platform === 'win32' ? ['aoci.exe'] : ['aoci'];
  return resolveToolExecutable(['HLHAYA_PORTA_TEST_AOCI', 'HLHAYA_PORTA_AOCI_PATH', 'AOCI_BIN'], names);
}

export function isIsolatedFromRealProfile(targetPath) {
  const full = path.resolve(targetPath);
  const realHomes = [
    homedir(),
    process.env.SystemRoot,
    path.join(tmpdir(), '..'),
  ]
    .filter(Boolean)
    .map((p) => path.resolve(p).toLowerCase());
  const normalized = full.toLowerCase();
  if (!path.isAbsolute(full)) return false;
  return !realHomes.some((root) => normalized === root);
}
