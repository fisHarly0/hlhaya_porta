import { open, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { redactSecrets } from '@hlhaya-porta/contracts';
import { redactLogLine } from './rolling-log.js';

export interface RedactedLogTail {
  path: string;
  exists: boolean;
  truncated: boolean;
  lineCount: number;
  tail: string;
}

export interface SupportBundleInput {
  appVersion: string;
  platform: string;
  nodeVersion: string;
  electronVersion?: string;
  logPath: string;
  maxLogBytes?: number;
  diagnostics?: unknown;
  diagnosticsError?: string;
  health?: unknown;
  trustedRootCount: number;
  restartHistory?: {
    recentRestarts: number;
    maxRestartsInWindow: number;
    windowMs: number;
  };
}

export interface SupportBundlePayload {
  schemaVersion: 'porta-support-bundle/v1';
  generatedAt: string;
  runtime: {
    appVersion: string;
    platform: string;
    nodeVersion: string;
    electronVersion?: string;
    trustedRootCount: number;
    restartHistory?: {
      recentRestarts: number;
      maxRestartsInWindow: number;
      windowMs: number;
    };
  };
  health: unknown;
  diagnostics: unknown;
  diagnosticsError?: string;
  hostLog: RedactedLogTail;
}

const SENSITIVE_FIELD_RE = /^(?:proxy-authorization|authorization|x-api-key|api[_-]?key|x-goog-api-key|x-porta-token|set-cookie|cookie|boot[_-]?token|access[_-]?token|refresh[_-]?token|bot[_-]?token|auth[_-]?token|session[_-]?token|client[_-]?secret|private[_-]?key|secret[_-]?key|credential|password|secret|token)$/i;

function redactTextTwice(raw: string): string {
  const step1 = redactLogLine(raw);
  const step2 = redactSecrets(step1).text;
  return redactLogLine(step2);
}

function redactRecursive(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return redactTextTwice(value);
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((item) => redactRecursive(item, seen));
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_FIELD_RE.test(k) && v !== undefined && v !== null) {
        out[k] = '[REDACTED:FIELD]';
      } else {
        out[k] = redactRecursive(v, seen);
      }
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

async function readTailSlice(filePath: string, maxBytes: number): Promise<{ exists: boolean; size: number; truncated: boolean; text: string }> {
  let fh: Awaited<ReturnType<typeof open>> | undefined;
  try {
    fh = await open(filePath, 'r');
    const info = await fh.stat();
    const totalSize = info.size;
    const readBytes = Math.min(totalSize, maxBytes);
    const offset = Math.max(0, totalSize - readBytes);
    const buf = Buffer.alloc(readBytes);
    let filled = 0;
    while (filled < readBytes) {
      const res = await fh.read(buf, filled, readBytes - filled, offset + filled);
      if (res.bytesRead <= 0) break;
      filled += res.bytesRead;
    }
    let raw = buf.subarray(0, filled).toString('utf8');
    const truncated = offset > 0;
    if (truncated) {
      const firstNewline = raw.indexOf('\n');
      raw = firstNewline >= 0 ? raw.slice(firstNewline + 1) : `[...truncated line...] ${raw.slice(-4096)}`;
    }
    return { exists: true, size: totalSize, truncated, text: raw.trimEnd() };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { exists: false, size: 0, truncated: false, text: '' };
    }
    throw err;
  } finally {
    await fh?.close().catch(() => {});
  }
}

/**
 * 读取宿主滚动日志尾部（含刚轮转时的 .1 上代剩余额度回溯）并双重脱敏；文件不存在时返回空摘要。
 */
export async function readRedactedLogTail(logPath: string, maxBytes = 256 * 1024): Promise<RedactedLogTail> {
  const limit = Math.max(4096, Math.min(512 * 1024, maxBytes));
  const current = await readTailSlice(logPath, limit);
  if (!current.exists) {
    return { path: logPath, exists: false, truncated: false, lineCount: 0, tail: '' };
  }

  let combinedRaw = current.text;
  let truncated = current.truncated;
  if (current.size < limit / 2) {
    const budget = limit - current.size;
    const rotated = await readTailSlice(`${logPath}.1`, budget).catch(() => null);
    if (rotated?.exists && rotated.text) {
      combinedRaw = [`--- ${path.basename(logPath)}.1 ---`, rotated.text, `--- ${path.basename(logPath)} ---`, combinedRaw]
        .filter(Boolean)
        .join('\n');
      truncated = truncated || rotated.truncated;
    }
  }

  const normalized = combinedRaw
    .split(/\r?\n/)
    .map((line) => redactTextTwice(line))
    .join('\n')
    .trimEnd();
  const lineCount = normalized ? normalized.split('\n').length : 0;
  return { path: logPath, exists: true, truncated, lineCount, tail: normalized };
}

/**
 * 组装供用户反馈问题的完整脱敏支持包载荷，所有嵌套字符串均经过凭据脱敏。
 */
export async function buildSupportBundlePayload(input: SupportBundleInput): Promise<SupportBundlePayload> {
  const hostLog = await readRedactedLogTail(input.logPath, input.maxLogBytes);
  return {
    schemaVersion: 'porta-support-bundle/v1',
    generatedAt: new Date().toISOString(),
    runtime: {
      appVersion: input.appVersion,
      platform: input.platform,
      nodeVersion: input.nodeVersion,
      ...(input.electronVersion ? { electronVersion: input.electronVersion } : {}),
      trustedRootCount: input.trustedRootCount,
      ...(input.restartHistory ? { restartHistory: input.restartHistory } : {}),
    },
    health: input.health === undefined ? null : redactRecursive(input.health),
    diagnostics: input.diagnostics === undefined ? null : redactRecursive(input.diagnostics),
    ...(input.diagnosticsError ? { diagnosticsError: redactTextTwice(input.diagnosticsError) } : {}),
    hostLog,
  };
}

/**
 * 以排他临时文件方式原子写入 ≤2 MiB 的 JSON 诊断/支持包。
 */
export async function writeJsonAtomicStrict(file: string, data: unknown): Promise<void> {
  const payload = JSON.stringify(data, null, 2);
  if (!payload || Buffer.byteLength(payload) > 2 * 1024 * 1024) {
    throw Error('DIAGNOSTIC_SIZE_LIMIT');
  }
  const temp = path.join(path.dirname(file), '.porta-diagnostics-' + randomUUID() + '.tmp');
  const handle = await open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(payload + '\n', 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, file);
  } catch (e) {
    await unlink(temp).catch((cleanupError) => {
      if ((cleanupError as NodeJS.ErrnoException).code !== 'ENOENT') throw cleanupError;
    });
    throw e;
  }
}
