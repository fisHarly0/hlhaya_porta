import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { lstat, mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type {
  DesktopUpdateCommand,
  DesktopUpdateInfo,
  DesktopUpdateResult,
} from '@hlhaya-porta/contracts';

export const DEFAULT_OFFICIAL_UPDATE_URL = 'https://api.hlhaya.cn/api/v1/porta/desktop/latest';
export const DEFAULT_GITHUB_RELEASE_URL = 'https://api.github.com/repos/fisHarly0/hlhaya_porta/releases/latest';
export const DEFAULT_RELEASES_PAGE = 'https://github.com/fisHarly0/hlhaya_porta/releases';

const ALLOWED_HTTPS_HOSTS = new Set([
  'api.hlhaya.cn',
  'porta.hlhaya.cn',
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

const MAX_MANIFEST_BYTES = 512 * 1024;
const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024;
const MAX_REDIRECTS = 5;

const sha256Hex = z.string().regex(/^[0-9a-fA-F]{64}$/);
const safeFilename = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/);

export const desktopUpdateCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('check') }),
  z.strictObject({ action: z.literal('open'), url: z.string().min(8).max(2048) }),
  z.strictObject({
    action: z.literal('download'),
    url: z.string().min(8).max(2048),
    expectedSha256: sha256Hex.optional(),
    filename: safeFilename.optional(),
  }),
]) satisfies z.ZodType<DesktopUpdateCommand>;

const officialManifestSchema = z.object({
  version: z.string().trim().min(1).max(64),
  downloadUrl: z.string().trim().min(8).max(2048).optional(),
  installerUrl: z.string().trim().min(8).max(2048).optional(),
  releaseUrl: z.string().trim().min(8).max(2048).optional(),
  sha256: sha256Hex.optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
  publishedAt: z.string().max(64).optional(),
  notes: z.string().max(16000).optional(),
});

const githubReleaseSchema = z.object({
  tag_name: z.string().trim().min(1).max(64),
  html_url: z.string().trim().min(8).max(2048).optional(),
  published_at: z.string().max(64).optional(),
  body: z.string().max(32000).optional(),
  assets: z
    .array(
      z.object({
        name: z.string().max(256),
        browser_download_url: z.string().max(2048),
        size: z.number().int().nonnegative().optional(),
        digest: z.string().max(128).optional(),
      }),
    )
    .default([]),
});

export interface DesktopUpdaterOptions {
  currentVersion: string;
  downloadsDir: string;
  openExternal: (url: string) => Promise<void> | void;
  officialUrl?: string;
  githubUrl?: string;
  allowLoopback?: boolean;
  request?: typeof fetch;
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^(?:desktop\/)?v/i, '');
}

interface ParsedSemver {
  core: [number, number, number];
  pre: string[];
}

function parseSemver(raw: string): ParsedSemver | null {
  const clean = normalizeVersion(raw);
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(clean);
  if (!m) return null;
  const pre = m[4] ? m[4].split(/[.-]/).filter(Boolean) : [];
  return { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre };
}

/** Returns > 0 if latest > current, 0 if equal, < 0 if older. */
export function compareSemver(currentRaw: string, latestRaw: string): number {
  const a = parseSemver(currentRaw);
  const b = parseSemver(latestRaw);
  if (!a || !b) return normalizeVersion(latestRaw).localeCompare(normalizeVersion(currentRaw));
  for (let i = 0; i < 3; i++) {
    if (b.core[i]! !== a.core[i]!) return b.core[i]! - a.core[i]!;
  }
  if (a.pre.length === 0 && b.pre.length === 0) return 0;
  if (a.pre.length === 0) return -1;
  if (b.pre.length === 0) return 1;
  const len = Math.max(a.pre.length, b.pre.length);
  for (let i = 0; i < len; i++) {
    const ap = a.pre[i];
    const bp = b.pre[i];
    if (ap === undefined) return 1;
    if (bp === undefined) return -1;
    const am = /^([a-zA-Z]*)(\d+)$/.exec(ap);
    const bm = /^([a-zA-Z]*)(\d+)$/.exec(bp);
    if (am && bm && am[1]!.toLowerCase() === bm[1]!.toLowerCase()) {
      const diff = Number(bm[2]) - Number(am[2]);
      if (diff !== 0) return diff;
      continue;
    }
    if (bp !== ap) return bp.localeCompare(ap);
  }
  return 0;
}

export function isAllowedUpdateUrl(raw: string, allowLoopback = false): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (u.protocol === 'https:') {
    if (u.port && u.port !== '443') return false;
    return ALLOWED_HTTPS_HOSTS.has(u.hostname.toLowerCase());
  }
  if (allowLoopback && u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) {
    return true;
  }
  return false;
}

function extractSha256FromText(text?: string): string | undefined {
  if (!text) return undefined;
  const match = /(?:sha-?256|digest)[\s:=`]*([0-9a-fA-F]{64})/i.exec(text);
  return match?.[1]?.toLowerCase();
}

async function fetchAllowlisted(
  request: typeof fetch,
  initialUrl: string,
  allowLoopback: boolean,
  timeoutMs: number,
  accept: string,
): Promise<Response> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isAllowedUpdateUrl(currentUrl, allowLoopback)) {
      throw new Error('UNTRUSTED_UPDATE_URL');
    }
    const res = await request(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
      headers: { Accept: accept, 'User-Agent': 'hlhaya-porta-desktop' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!loc) throw new Error('BAD_REDIRECT');
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }
    return res;
  }
  throw new Error('TOO_MANY_REDIRECTS');
}

async function readBoundedJson(res: Response, maxBytes: number): Promise<unknown> {
  if (!res.ok || !res.body) throw new Error(`HTTP_${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error('MANIFEST_TOO_LARGE');
    }
    text += decoder.decode(value, { stream: true });
  }
  return JSON.parse(text + decoder.decode()) as unknown;
}

async function resolveUniqueDestination(dir: string, filename: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  const parsed = path.parse(filename);
  const base = parsed.name.slice(0, 96) || 'Porta-Setup';
  const ext = parsed.ext.slice(0, 16);
  for (let i = 0; i < 50; i++) {
    const candidate = path.join(dir, i === 0 ? `${base}${ext}` : `${base}-${i}${ext}`);
    try {
      await lstat(candidate);
    } catch {
      return candidate;
    }
  }
  return path.join(dir, `${base}-${randomBytes(4).toString('hex')}${ext}`);
}

export class DesktopUpdater {
  private readonly request: typeof fetch;
  private readonly officialUrl: string;
  private readonly githubUrl: string;
  private readonly allowLoopback: boolean;

  constructor(private readonly options: DesktopUpdaterOptions) {
    this.request = options.request ?? fetch;
    this.officialUrl = options.officialUrl ?? DEFAULT_OFFICIAL_UPDATE_URL;
    this.githubUrl = options.githubUrl ?? DEFAULT_GITHUB_RELEASE_URL;
    this.allowLoopback = Boolean(options.allowLoopback);
  }

  async run(input: DesktopUpdateCommand): Promise<DesktopUpdateResult> {
    const cmd = desktopUpdateCommand.parse(input);
    if (cmd.action === 'check') return this.check();
    if (cmd.action === 'open') return this.open(cmd.url);
    return this.download(cmd.url, cmd.expectedSha256, cmd.filename);
  }

  private async check(): Promise<DesktopUpdateResult> {
    const currentVersion = normalizeVersion(this.options.currentVersion);

    // 1. Primary official manifest channel
    try {
      const res = await fetchAllowlisted(
        this.request,
        this.officialUrl,
        this.allowLoopback,
        8000,
        'application/json',
      );
      const parsed = officialManifestSchema.parse(await readBoundedJson(res, MAX_MANIFEST_BYTES));
      const latestVersion = normalizeVersion(parsed.version);
      const rawDownload = parsed.downloadUrl ?? parsed.installerUrl;
      const downloadUrl =
        rawDownload && isAllowedUpdateUrl(rawDownload, this.allowLoopback) ? rawDownload : undefined;
      const releaseUrl =
        parsed.releaseUrl && isAllowedUpdateUrl(parsed.releaseUrl, this.allowLoopback)
          ? parsed.releaseUrl
          : DEFAULT_RELEASES_PAGE;
      const info: DesktopUpdateInfo = {
        currentVersion,
        latestVersion,
        hasUpdate: compareSemver(currentVersion, latestVersion) > 0,
        source: 'official',
        downloadUrl,
        releaseUrl,
        sha256: parsed.sha256?.toLowerCase(),
        sizeBytes: parsed.sizeBytes,
        publishedAt: parsed.publishedAt,
        notes: parsed.notes,
      };
      return { kind: 'checked', info };
    } catch {
      // Fall back to GitHub Releases below.
    }

    // 2. GitHub Releases fallback channel
    try {
      const res = await fetchAllowlisted(
        this.request,
        this.githubUrl,
        this.allowLoopback,
        10000,
        'application/vnd.github+json',
      );
      const parsed = githubReleaseSchema.parse(await readBoundedJson(res, MAX_MANIFEST_BYTES));
      const latestVersion = normalizeVersion(parsed.tag_name);
      const winAsset =
        parsed.assets.find((a) => /setup.*\.exe$/i.test(a.name)) ??
        parsed.assets.find((a) => /\.exe$/i.test(a.name)) ??
        parsed.assets.find((a) => /win.*\.zip$/i.test(a.name)) ??
        parsed.assets[0];
      const downloadUrl =
        winAsset && isAllowedUpdateUrl(winAsset.browser_download_url, this.allowLoopback)
          ? winAsset.browser_download_url
          : undefined;
      const releaseUrl =
        parsed.html_url && isAllowedUpdateUrl(parsed.html_url, this.allowLoopback)
          ? parsed.html_url
          : DEFAULT_RELEASES_PAGE;
      const digestFromAsset = winAsset?.digest?.replace(/^sha256:/i, '');
      const sha256 =
        (digestFromAsset && /^[0-9a-fA-F]{64}$/.test(digestFromAsset)
          ? digestFromAsset.toLowerCase()
          : undefined) ?? extractSha256FromText(parsed.body);
      const info: DesktopUpdateInfo = {
        currentVersion,
        latestVersion,
        hasUpdate: compareSemver(currentVersion, latestVersion) > 0,
        source: 'github',
        downloadUrl,
        releaseUrl,
        sha256,
        sizeBytes: winAsset?.size,
        publishedAt: parsed.published_at,
        notes: parsed.body?.slice(0, 4000),
      };
      return { kind: 'checked', info };
    } catch {
      return {
        kind: 'error',
        code: 'UPDATE_SOURCE_UNREACHABLE',
        message: '暂无法连接官方更新清单与 GitHub Releases，请检查网络或稍后重试。',
      };
    }
  }

  private async open(url: string): Promise<DesktopUpdateResult> {
    if (!isAllowedUpdateUrl(url, this.allowLoopback)) {
      return {
        kind: 'error',
        code: 'UNTRUSTED_UPDATE_URL',
        message: '仅允许打开官方域名或 GitHub Releases 安全链接。',
      };
    }
    await this.options.openExternal(url);
    return { kind: 'opened' };
  }

  private async download(
    url: string,
    expectedSha256?: string,
    requestedFilename?: string,
  ): Promise<DesktopUpdateResult> {
    if (!isAllowedUpdateUrl(url, this.allowLoopback)) {
      return {
        kind: 'error',
        code: 'UNTRUSTED_UPDATE_URL',
        message: '拒绝从非白名单地址下载安装包。',
      };
    }
    let partPath = '';
    try {
      const res = await fetchAllowlisted(
        this.request,
        url,
        this.allowLoopback,
        300_000,
        'application/octet-stream, */*',
      );
      if (!res.ok || !res.body) {
        return { kind: 'error', code: `HTTP_${res.status}`, message: `下载失败（HTTP ${res.status}）。` };
      }
      const fallbackName =
        path.basename(new URL(url).pathname).replace(/[^A-Za-z0-9._-]/g, '_') || 'Porta-Desktop-Setup.exe';
      const chosenName = requestedFilename ?? (safeFilename.safeParse(fallbackName).success ? fallbackName : 'Porta-Desktop-Setup.exe');
      await mkdir(this.options.downloadsDir, { recursive: true });
      partPath = path.join(
        this.options.downloadsDir,
        `.porta-update-${randomBytes(6).toString('hex')}.part`,
      );
      const hash = createHash('sha256');
      const writer = createWriteStream(partPath, { flags: 'wx' });
      const reader = res.body.getReader();
      let bytes = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > MAX_DOWNLOAD_BYTES) {
            await reader.cancel();
            throw new Error('DOWNLOAD_TOO_LARGE');
          }
          hash.update(value);
          if (!writer.write(value)) {
            await new Promise<void>((resolve, reject) => {
              writer.once('drain', resolve);
              writer.once('error', reject);
            });
          }
        }
        await new Promise<void>((resolve, reject) => {
          writer.end((err?: Error | null) => (err ? reject(err) : resolve()));
        });
      } catch (err) {
        writer.destroy();
        throw err;
      }

      const actualSha256 = hash.digest('hex').toLowerCase();
      if (expectedSha256 && actualSha256 !== expectedSha256.toLowerCase()) {
        await rm(partPath, { force: true }).catch(() => {});
        return {
          kind: 'error',
          code: 'SHA256_MISMATCH',
          message: '安装包 SHA-256 校验失败，已自动销毁损坏或被篡改的临时文件。',
        };
      }

      const finalPath = await resolveUniqueDestination(this.options.downloadsDir, chosenName);
      await rename(partPath, finalPath);
      partPath = '';
      return {
        kind: 'downloaded',
        filePath: finalPath,
        sha256: actualSha256,
        verified: Boolean(expectedSha256),
      };
    } catch (err) {
      if (partPath) await rm(partPath, { force: true }).catch(() => {});
      const code = err instanceof Error ? err.message : 'DOWNLOAD_FAILED';
      return {
        kind: 'error',
        code,
        message:
          code === 'UNTRUSTED_UPDATE_URL'
            ? '重定向目标不在官方安全白名单内，已中止下载。'
            : '安装包下载中断，已清理临时文件，请重试。',
      };
    }
  }
}
