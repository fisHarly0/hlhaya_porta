import { spawn } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {
  redactSecrets,
  type WorkspaceDiagnosticItem,
  type WorkspaceDiagnosticSeverity,
  type WorkspaceDiagnosticsReport,
  type WorkspaceReferenceMatch,
} from '@hlhaya-porta/contracts';
import { decode, limit } from './file-data.js';
import { CapabilityFault, isWorkspacePathAllowed, requireOk, type Workspace } from './workspace.js';
import { collectWorkspaceFiles } from './workspace-symbols.js';

const CODE_REF_EXT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rs)$/i;
const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const SAFE_TSC_ENV_KEYS = new Set([
  'path',
  'pathext',
  'comspec',
  'systemroot',
  'windir',
  'temp',
  'tmp',
  'home',
  'userprofile',
  'lang',
]);

function buildSanitizedTscEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => SAFE_TSC_ENV_KEYS.has(k.toLowerCase())),
  );
  env.ELECTRON_RUN_AS_NODE = '1';
  return env;
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function offsetToLineCol(text: string, offset: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(text.length, offset));
  let line = 1;
  let lastNl = -1;
  for (let i = 0; i < clamped; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lastNl = i;
    }
  }
  return { line, column: clamped - lastNl };
}

function buildReferenceRegex(symbol: string): RegExp {
  const escaped = escapeRegExp(symbol);
  if (IDENTIFIER_RE.test(symbol)) {
    return new RegExp(`(?<![A-Za-z0-9_$])${escaped}(?![A-Za-z0-9_$])`, 'g');
  }
  return new RegExp(escaped, 'g');
}

function isDeclarationLine(lineText: string, symbol: string): boolean {
  if (!IDENTIFIER_RE.test(symbol)) return false;
  const escaped = escapeRegExp(symbol);
  const declRe = new RegExp(
    `^\\s*(?:export\\s+)?(?:default\\s+)?(?:declare\\s+)?(?:async\\s+)?(?:function\\*?|class|interface|type|enum|const|let|var|def|fn|struct|trait)\\s+${escaped}(?![A-Za-z0-9_$])`,
  );
  return declRe.test(lineText);
}

/**
 * 在已授权工作区代码文件中检索目标符号全部精确引用位置（含声明启发式标记）。
 */
export async function findWorkspaceReferences(
  ws: Workspace,
  input: { symbol: string; subDir?: string; limit?: number },
  signal?: AbortSignal,
): Promise<{ symbol: string; matches: WorkspaceReferenceMatch[]; truncated: boolean }> {
  const symbol = input.symbol.trim();
  requireOk(symbol.length >= 1 && symbol.length <= 128, 'INVALID_INPUT', 'symbol 必须为 1–128 字符。');
  const maxMatches = Math.max(1, Math.min(200, input.limit ?? 50));
  const rawFiles = await collectWorkspaceFiles(ws, 2000, input.subDir ?? '', signal);
  const files = rawFiles.filter((rel) => CODE_REF_EXT.test(rel));
  const matcher = buildReferenceRegex(symbol);
  const matches: WorkspaceReferenceMatch[] = [];
  let truncated = rawFiles.length >= 2000;

  for (const rel of files) {
    signal?.throwIfAborted();
    if (matches.length >= maxMatches) {
      truncated = true;
      break;
    }
    try {
      const bytes = await ws.readBytes(rel, true, limit);
      if (!bytes) continue;
      const text = decode(bytes).text;
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const lineText = lines[i];
        if (!lineText.includes(symbol)) continue;
        matcher.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = matcher.exec(lineText)) !== null) {
          if (matches.length >= maxMatches) {
            truncated = true;
            break;
          }
          matches.push({
            path: rel,
            line: i + 1,
            column: m.index + 1,
            preview: lineText.trim().slice(0, 220),
            ...(isDeclarationLine(lineText, symbol) ? { isDeclaration: true } : {}),
          });
        }
        if (truncated) break;
      }
    } catch (e) {
      if (e instanceof CapabilityFault || (e as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw e;
    }
  }

  matches.sort((a, b) => {
    const declDiff = Number(Boolean(b.isDeclaration)) - Number(Boolean(a.isDeclaration));
    if (declDiff !== 0) return declDiff;
    return a.path.localeCompare(b.path) || a.line - b.line || a.column - b.column;
  });

  return { symbol, matches, truncated };
}

/**
 * 解析 tsc `--noEmit --pretty false` 输出为相对工作区路径的结构化诊断项，过滤越界与受限路径。
 */
export function parseTscDiagnosticsOutput(
  rawText: string,
  wsRoot: string,
  maxItems = 100,
): { items: WorkspaceDiagnosticItem[]; truncated: boolean } {
  const items: WorkspaceDiagnosticItem[] = [];
  let truncated = false;
  const resolvedRoot = path.resolve(wsRoot);
  const diagRe = /^(.+?)\((\d+),(\d+)\):\s+(error|warning|info)\s+(TS\d+):\s+(.+)$/;

  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = diagRe.exec(line);
    if (!match) continue;
    if (items.length >= maxItems) {
      truncated = true;
      break;
    }
    const [, rawFile, lineStr, colStr, sev, code, message] = match;
    const absTarget = path.isAbsolute(rawFile)
      ? path.resolve(rawFile)
      : path.resolve(resolvedRoot, rawFile);
    const rel = path.relative(resolvedRoot, absTarget);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    const normalizedRel = rel.replaceAll('\\', '/');
    if (!isWorkspacePathAllowed(normalizedRel) || normalizedRel.includes('node_modules/')) continue;
    items.push({
      path: normalizedRel,
      line: Math.max(1, Number(lineStr)),
      column: Math.max(1, Number(colStr)),
      severity: sev as WorkspaceDiagnosticSeverity,
      source: 'tsc',
      code,
      message: redactSecrets(message.trim()).text.slice(0, 500),
    });
  }
  return { items, truncated };
}

async function resolveInsideWorkspace(realRoot: string, candidate: string): Promise<string | null> {
  try {
    await fs.access(candidate, fsConstants.R_OK);
    const resolved = await fs.realpath(candidate);
    const rel = path.relative(realRoot, resolved);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return resolved;
  } catch {
    return null;
  }
}

async function runLocalTsc(
  wsRoot: string,
  maxItems: number,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ used: boolean; items: WorkspaceDiagnosticItem[]; truncated: boolean }> {
  if (signal?.aborted) return { used: false, items: [], truncated: false };
  const realRoot = await fs.realpath(wsRoot).catch(() => null);
  if (!realRoot) return { used: false, items: [], truncated: false };

  const realTsconfig = await resolveInsideWorkspace(realRoot, path.join(realRoot, 'tsconfig.json'));
  const realTscJs = await resolveInsideWorkspace(
    realRoot,
    path.join(realRoot, 'node_modules', 'typescript', 'bin', 'tsc'),
  );
  if (!realTsconfig || !realTscJs) return { used: false, items: [], truncated: false };

  return await new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ used: false, items: [], truncated: false });
      return;
    }
    const child = spawn(process.execPath, [realTscJs, '--noEmit', '--pretty', 'false'], {
      cwd: realRoot,
      env: buildSanitizedTscEnv(),
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let output = '';
    const capBytes = 512 * 1024;
    let outputTruncated = false;
    const appendChunk = (buf: Buffer) => {
      if (output.length < capBytes) {
        output += buf.toString('utf8');
        if (output.length > capBytes) {
          output = output.slice(0, capBytes);
          outputTruncated = true;
        }
      } else {
        outputTruncated = true;
      }
    };
    child.stdout?.on('data', appendChunk);
    child.stderr?.on('data', appendChunk);

    let settled = false;
    let timedOut = false;
    const finish = (used: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      const parsed = parseTscDiagnosticsOutput(output, realRoot, maxItems);
      resolve({ used, items: parsed.items, truncated: parsed.truncated || timedOut || outputTruncated });
    };
    const onAbort = () => {
      try { child.kill(); } catch {}
      finish(false);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch {}
      finish(true);
    }, timeoutMs);

    child.on('error', () => finish(false));
    child.on('close', () => finish(true));
  });
}

/**
 * 收集工作区轻量 JSON 语法诊断与本地 `tsc --noEmit` 类型诊断（白名单环境变量、realpath 与超时上界保护）。
 */
export async function collectWorkspaceDiagnostics(
  ws: Workspace,
  input: { maxItems?: number; includeTsc?: boolean; timeoutMs?: number } = {},
  signal?: AbortSignal,
): Promise<WorkspaceDiagnosticsReport> {
  const started = Date.now();
  const maxItems = Math.max(1, Math.min(200, input.maxItems ?? 100));
  const timeoutMs = Math.max(1000, Math.min(30_000, input.timeoutMs ?? 15_000));
  const sources: Array<'json' | 'tsc'> = ['json'];
  const items: WorkspaceDiagnosticItem[] = [];
  let truncated = false;

  const rawFiles = await collectWorkspaceFiles(ws, 1500, '', signal);
  const jsonFiles = rawFiles.filter((rel) => rel.toLowerCase().endsWith('.json'));
  for (const rel of jsonFiles) {
    signal?.throwIfAborted();
    if (items.length >= maxItems) {
      truncated = true;
      break;
    }
    try {
      const bytes = await ws.readBytes(rel, true, 512 * 1024);
      if (!bytes) continue;
      const text = decode(bytes).text;
      try {
        JSON.parse(text);
      } catch (syntaxErr) {
        const msg = syntaxErr instanceof Error ? syntaxErr.message : String(syntaxErr);
        const posMatch = /position\s+(\d+)/i.exec(msg);
        const loc = posMatch
          ? offsetToLineCol(text, Number(posMatch[1]))
          : { line: 1, column: 1 };
        items.push({
          path: rel,
          line: loc.line,
          column: loc.column,
          severity: 'error',
          source: 'json',
          code: 'JSON_SYNTAX',
          message: redactSecrets(msg).text.slice(0, 400),
        });
      }
    } catch (e) {
      if (e instanceof CapabilityFault || (e as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw e;
    }
  }

  if (input.includeTsc !== false && !truncated) {
    const remaining = maxItems - items.length;
    const tsc = await runLocalTsc(ws.root, remaining, timeoutMs, signal);
    if (tsc.used) {
      sources.push('tsc');
      items.push(...tsc.items);
      if (tsc.truncated || items.length >= maxItems) truncated = true;
    }
  }

  return {
    scannedAt: new Date().toISOString(),
    sources,
    truncated,
    durationMs: Date.now() - started,
    items: items.slice(0, maxItems),
  };
}
