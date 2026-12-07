import * as fs from 'node:fs/promises';
import path from 'node:path';
import { redactSecrets } from '@hlhaya-porta/contracts';
import { CapabilityFault, decode, limit, requireOk } from './file-data.js';
import { gitProgram } from './git-program.js';
import { runProcess } from './process.js';
import { collectWorkspaceFiles, SKIP_DIRS } from './workspace-symbols.js';
import { isWorkspacePathAllowed, type Workspace } from './workspace.js';

const MAX_SCAN_FILES = 10_000;
const MAX_LINE_SCAN_CHARS = 8_192;
const GREP_CONCURRENCY = 8;
const GREP_DEADLINE_MS = 10_000;

export function globToRegExp(glob: string): RegExp {
  const norm = glob.trim().replaceAll('\\', '/').replace(/^\.\//, '');
  let regex = '^';
  let inBrace = false;

  for (let i = 0; i < norm.length; i++) {
    const ch = norm[i]!;
    if (ch === '*') {
      if (norm[i + 1] === '*') {
        if (norm[i + 2] === '/') {
          regex += '(?:.*/)?';
          i += 2;
        } else {
          regex += '.*';
          i += 1;
        }
      } else {
        regex += '[^/]*';
      }
      continue;
    }
    if (ch === '?') {
      regex += '[^/]';
      continue;
    }
    if (ch === '{' && !inBrace && norm.indexOf('}', i + 1) !== -1) {
      inBrace = true;
      regex += '(?:';
      continue;
    }
    if (ch === '}' && inBrace) {
      inBrace = false;
      regex += ')';
      continue;
    }
    if (ch === ',' && inBrace) {
      regex += '|';
      continue;
    }
    regex += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  regex += '$';
  return new RegExp(regex, 'i');
}

function readQuantifier(pattern: string, idx: number): { len: number; repeatsMany: boolean; isOptionalOrVar: boolean; unsafeBound: boolean } | null {
  const ch = pattern[idx];
  if (ch === '+') {
    return { len: pattern[idx + 1] === '?' ? 2 : 1, repeatsMany: true, isOptionalOrVar: false, unsafeBound: false };
  }
  if (ch === '*') {
    return { len: pattern[idx + 1] === '?' ? 2 : 1, repeatsMany: true, isOptionalOrVar: true, unsafeBound: false };
  }
  if (ch === '?') {
    return { len: pattern[idx + 1] === '?' ? 2 : 1, repeatsMany: false, isOptionalOrVar: true, unsafeBound: false };
  }
  if (ch === '{') {
    const m = /^\{(\d+)(,(\d*))?\}\??/.exec(pattern.slice(idx));
    if (m) {
      const min = Number(m[1]);
      const hasComma = Boolean(m[2]);
      const max = m[3] ? Number(m[3]) : hasComma ? Infinity : min;
      return {
        len: m[0].length,
        repeatsMany: max > 1,
        isOptionalOrVar: min !== max || min === 0,
        unsafeBound: min > 64 || (Number.isFinite(max) && max > 64) || max < min,
      };
    }
  }
  return null;
}

export function isSafeSearchRegex(pattern: string): boolean {
  if (!pattern || pattern.length > 256) return false;
  if (/\\[1-9]/.test(pattern) || /\\k</.test(pattern) || /\(\?[<!=]/.test(pattern)) return false;

  const stack: Array<{ hasRepeater: boolean; hasOptionalOrVar: boolean; hasAlternation: boolean }> = [];
  let inClass = false;
  let prevWasQuantifier = false;

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (inClass) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === ']') {
        inClass = false;
        const q = readQuantifier(pattern, i + 1);
        if (q) {
          if (q.unsafeBound) return false;
          if (q.repeatsMany) for (const f of stack) f.hasRepeater = true;
          if (q.isOptionalOrVar) for (const f of stack) f.hasOptionalOrVar = true;
          prevWasQuantifier = true;
          i += q.len;
        } else {
          prevWasQuantifier = false;
        }
      }
      continue;
    }
    if (ch === '\\') {
      const q = readQuantifier(pattern, i + 2);
      if (q) {
        if (q.unsafeBound) return false;
        if (q.repeatsMany) for (const f of stack) f.hasRepeater = true;
        if (q.isOptionalOrVar) for (const f of stack) f.hasOptionalOrVar = true;
        prevWasQuantifier = true;
        i += 1 + q.len;
      } else {
        prevWasQuantifier = false;
        i += 1;
      }
      continue;
    }
    if (ch === '[') {
      inClass = true;
      continue;
    }
    if (ch === '(') {
      stack.push({ hasRepeater: false, hasOptionalOrVar: false, hasAlternation: false });
      prevWasQuantifier = false;
      if (pattern.slice(i + 1, i + 3) === '?:') i += 2;
      continue;
    }
    if (ch === '|') {
      const top = stack.at(-1);
      if (top) top.hasAlternation = true;
      prevWasQuantifier = false;
      continue;
    }
    if (ch === ')') {
      const popped = stack.pop();
      if (!popped) return false;
      const q = readQuantifier(pattern, i + 1);
      for (const frame of stack) {
        if (popped.hasRepeater) frame.hasRepeater = true;
        if (popped.hasOptionalOrVar) frame.hasOptionalOrVar = true;
        if (popped.hasAlternation) frame.hasAlternation = true;
      }
      if (q) {
        if (q.unsafeBound) return false;
        if (q.repeatsMany && (popped.hasRepeater || popped.hasOptionalOrVar || popped.hasAlternation)) {
          return false;
        }
        if (q.repeatsMany) for (const f of stack) f.hasRepeater = true;
        if (q.isOptionalOrVar) for (const f of stack) f.hasOptionalOrVar = true;
        i += q.len;
        prevWasQuantifier = true;
      } else {
        prevWasQuantifier = false;
      }
      continue;
    }
    const q = readQuantifier(pattern, i);
    if (q) {
      if (prevWasQuantifier || q.unsafeBound) return false;
      if (q.repeatsMany) for (const f of stack) f.hasRepeater = true;
      if (q.isOptionalOrVar) for (const f of stack) f.hasOptionalOrVar = true;
      i += q.len - 1;
      prevWasQuantifier = true;
      continue;
    }
    prevWasQuantifier = false;
  }

  if (inClass || stack.length > 0) return false;
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

function hasSkippedSegment(relPath: string): boolean {
  return relPath.split('/').some((seg) => SKIP_DIRS.has(seg));
}

async function tryListViaGit(
  ws: Workspace,
  subDir: string,
  maxFiles: number,
  signal: AbortSignal,
): Promise<{ files: string[]; truncated: boolean } | null> {
  try {
    const top = await runProcess(
      gitProgram,
      ['--no-pager', 'rev-parse', '--show-toplevel'],
      ws.root,
      signal,
      8192,
      true,
    );
    if (top.code !== 0) return null;
    if (path.relative(ws.root, top.bytes.toString('utf8').trim()) !== '') return null;

    const targetSpec = subDir || '.';
    const res = await runProcess(
      gitProgram,
      ['--no-optional-locks', 'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', targetSpec],
      ws.root,
      signal,
      8 * 1024 * 1024,
      true,
    );
    if (res.code !== 0) return null;

    const rawList = res.bytes.toString('utf8').split('\0').filter(Boolean);
    const out: string[] = [];
    for (let i = 0; i < rawList.length; i++) {
      const norm = rawList[i]!.replaceAll('\\', '/');
      if (!isWorkspacePathAllowed(norm) || hasSkippedSegment(norm)) continue;
      if (out.length >= maxFiles) {
        return { files: out.sort(), truncated: true };
      }
      out.push(norm);
    }
    return { files: out.sort(), truncated: false };
  } catch {
    return null;
  }
}

async function listCandidateFiles(
  ws: Workspace,
  subDir: string,
  maxFiles: number,
  signal: AbortSignal,
): Promise<{ files: string[]; truncated: boolean }> {
  const cleanDir = subDir ? subDir.replaceAll('\\', '/').replace(/\/+$/, '') : '';
  if (cleanDir) {
    await ws.locate(cleanDir, { directory: true });
  }
  const gitListed = await tryListViaGit(ws, cleanDir, maxFiles, signal);
  if (gitListed) return gitListed;
  const walked = await collectWorkspaceFiles(ws, maxFiles + 1, cleanDir, signal);
  return {
    files: walked.slice(0, maxFiles),
    truncated: walked.length > maxFiles,
  };
}

function rankFilePath(rel: string, query: string): number {
  if (!query) return 1;
  const low = rel.toLowerCase();
  const q = query.toLowerCase();
  if (low === q) return 100;
  const base = path.posix.basename(low);
  if (base.startsWith(q)) return 85;
  if (base.includes(q)) return 70;
  if (low.includes(q)) return 50;
  let qi = 0;
  for (let i = 0; i < low.length && qi < q.length; i++) {
    if (low[i] === q[qi]) qi++;
  }
  return qi === q.length ? 25 : 0;
}

export async function findWorkspaceFiles(
  ws: Workspace,
  opts: { query?: string; glob?: string; path?: string; maxResults?: number },
  signal: AbortSignal,
): Promise<{ totalScanned: number; truncated: boolean; files: Array<{ path: string; bytes: number }> }> {
  await ws.verify();
  const subDir = opts.path?.trim().replaceAll('\\', '/').replace(/^\.\//, '') ?? '';
  const { files, truncated } = await listCandidateFiles(ws, subDir, MAX_SCAN_FILES, signal);
  const globRe = opts.glob?.trim() ? globToRegExp(opts.glob) : null;
  const q = opts.query?.trim() ?? '';
  const capped = Math.min(200, Math.max(1, Math.trunc(opts.maxResults ?? 50)));

  const matched = files
    .filter((f) => (!globRe || globRe.test(f)))
    .map((f) => ({ path: f, score: rankFilePath(f, q) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));

  const out: Array<{ path: string; bytes: number }> = [];
  for (const item of matched) {
    if (out.length >= capped) break;
    signal.throwIfAborted();
    try {
      const abs = await ws.locate(item.path);
      const st = await fs.lstat(abs);
      if (st.isFile()) out.push({ path: item.path, bytes: st.size });
    } catch {
      // 跳过并发删除或受限/重定向路径
    }
  }

  return {
    totalScanned: files.length,
    truncated: truncated || matched.length > out.length,
    files: out,
  };
}

export interface GrepMatchItem {
  file: string;
  line: number;
  column: number;
  text: string;
  before?: string[];
  after?: string[];
}

export async function grepWorkspace(
  ws: Workspace,
  opts: {
    pattern: string;
    isRegex?: boolean;
    caseSensitive?: boolean;
    path?: string;
    glob?: string;
    contextLines?: number;
    maxResults?: number;
  },
  signal: AbortSignal,
): Promise<{ totalMatches: number; truncated: boolean; scannedFiles: number; matches: GrepMatchItem[] }> {
  await ws.verify();
  requireOk(opts.pattern.length > 0, 'INVALID_PATTERN', '搜索关键词不能为空。');
  const isRegex = Boolean(opts.isRegex);
  const caseSensitive = Boolean(opts.caseSensitive);
  if (isRegex) {
    requireOk(
      isSafeSearchRegex(opts.pattern),
      'UNSAFE_REGEX',
      '正则表达式存在潜在回溯风险或语法非法。',
      '请改用字面量搜索（isRegex: false）或移除嵌套量词与环视。',
    );
  }

  const matcher = isRegex ? new RegExp(opts.pattern, caseSensitive ? '' : 'i') : null;
  const literalNeedle = caseSensitive ? opts.pattern : opts.pattern.toLowerCase();
  const ctxLines = Math.min(5, Math.max(0, Math.trunc(opts.contextLines ?? 0)));
  const maxResults = Math.min(200, Math.max(1, Math.trunc(opts.maxResults ?? 50)));
  const globRe = opts.glob?.trim() ? globToRegExp(opts.glob) : null;

  const targetPath = opts.path?.trim().replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '') ?? '';
  let candidateFiles: string[] = [];
  let listTruncated = false;

  if (targetPath) {
    requireOk(isWorkspacePathAllowed(targetPath), 'PATH_DENIED');
    let abs: string;
    let isDir = false;
    try {
      abs = await ws.locate(targetPath);
    } catch (e) {
      if ((e as { code?: string }).code === 'UNSUPPORTED_FILE') {
        abs = await ws.locate(targetPath, { directory: true });
        isDir = true;
      } else {
        throw e;
      }
    }
    const st = await fs.lstat(abs);
    if (st.isDirectory() || isDir) {
      const listed = await listCandidateFiles(ws, targetPath, MAX_SCAN_FILES, signal);
      candidateFiles = listed.files;
      listTruncated = listed.truncated;
    } else {
      candidateFiles = [targetPath];
    }
  } else {
    const listed = await listCandidateFiles(ws, '', MAX_SCAN_FILES, signal);
    candidateFiles = listed.files;
    listTruncated = listed.truncated;
  }

  if (globRe) {
    candidateFiles = candidateFiles.filter((f) => globRe.test(f));
  }

  const matches: GrepMatchItem[] = [];
  let hitCap = false;
  let scannedFiles = 0;
  let cursor = 0;
  const deadline = Date.now() + GREP_DEADLINE_MS;

  const worker = async () => {
    while (cursor < candidateFiles.length && !hitCap && Date.now() < deadline) {
      signal.throwIfAborted();
      const rel = candidateFiles[cursor++]!;
      let bytes: Buffer | null;
      try {
        bytes = await ws.readBytes(rel, true, limit);
      } catch {
        continue;
      }
      if (!bytes) continue;
      let text: string;
      try {
        text = decode(bytes).text;
      } catch {
        continue;
      }
      scannedFiles += 1;
      const lines = text.split(/\r\n|\r|\n/);

      for (let i = 0; i < lines.length; i++) {
        if (matches.length >= maxResults) {
          hitCap = true;
          break;
        }
        const rawLine = lines[i]!;
        const scanLine =
          rawLine.length > MAX_LINE_SCAN_CHARS ? rawLine.slice(0, MAX_LINE_SCAN_CHARS) : rawLine;
        let col = -1;
        if (matcher) {
          const m = matcher.exec(scanLine);
          if (m) col = m.index + 1;
        } else {
          const hay = caseSensitive ? scanLine : scanLine.toLowerCase();
          const idx = hay.indexOf(literalNeedle);
          if (idx !== -1) col = idx + 1;
        }
        if (col === -1) continue;

        const cleanLine = redactSecrets(scanLine).text;
        const item: GrepMatchItem = {
          file: rel,
          line: i + 1,
          column: col,
          text: cleanLine,
        };
        if (ctxLines > 0) {
          if (i > 0) {
            item.before = lines
              .slice(Math.max(0, i - ctxLines), i)
              .map((ln) => redactSecrets(ln.slice(0, MAX_LINE_SCAN_CHARS)).text);
          }
          if (i + 1 < lines.length) {
            item.after = lines
              .slice(i + 1, Math.min(lines.length, i + 1 + ctxLines))
              .map((ln) => redactSecrets(ln.slice(0, MAX_LINE_SCAN_CHARS)).text);
          }
        }
        matches.push(item);
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(GREP_CONCURRENCY, Math.max(1, candidateFiles.length)) }, () =>
      worker(),
    ),
  );

  matches.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return {
    totalMatches: matches.length,
    truncated: hitCap || listTruncated || Date.now() >= deadline,
    scannedFiles,
    matches: matches.slice(0, maxResults),
  };
}

export async function listDirectoryTree(
  ws: Workspace,
  opts: {
    path?: string;
    recursive?: boolean;
    maxDepth?: number;
    maxEntries?: number;
    cursor?: string;
  },
  signal?: AbortSignal,
) {
  const dir = opts.path?.trim().replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '') ?? '';
  if (!opts.recursive) {
    return ws.listDirectory(dir, opts.cursor, opts.maxEntries);
  }

  await ws.verify();
  const maxDepth = Math.min(3, Math.max(1, Math.trunc(opts.maxDepth ?? 2)));
  const maxEntries = Math.min(200, Math.max(1, Math.trunc(opts.maxEntries ?? 120)));
  if (dir) await ws.locate(dir, { directory: true });

  const entries: Array<{ name: string; relativePath: string; kind: 'directory' | 'file'; depth: number }> = [];
  const queue: Array<{ rel: string; depth: number }> = [{ rel: dir, depth: 0 }];
  let truncated = false;

  while (queue.length > 0 && entries.length < maxEntries) {
    signal?.throwIfAborted();
    const cur = queue.shift()!;
    let abs: string;
    try {
      abs = cur.rel ? await ws.locate(cur.rel, { directory: true }) : ws.root;
    } catch {
      continue;
    }
    const items: Array<{ name: string; relativePath: string; kind: 'directory' | 'file' }> = [];
    for await (const entry of await fs.opendir(abs)) {
      const rel = cur.rel ? `${cur.rel}/${entry.name}` : entry.name;
      if (!isWorkspacePathAllowed(rel) || (!entry.isDirectory() && !entry.isFile())) continue;
      if (entry.isDirectory() && (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.'))) continue;
      try {
        await ws.locate(rel, { directory: entry.isDirectory() });
        items.push({ name: entry.name, relativePath: rel, kind: entry.isDirectory() ? 'directory' : 'file' });
      } catch {
        // 跳过失效或重定向条目
      }
    }
    items.sort((a, b) =>
      a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'directory' ? -1 : 1,
    );
    for (const item of items) {
      if (entries.length >= maxEntries) {
        truncated = true;
        break;
      }
      entries.push({ ...item, depth: cur.depth + 1 });
      if (item.kind === 'directory' && cur.depth + 1 < maxDepth) {
        queue.push({ rel: item.relativePath, depth: cur.depth + 1 });
      }
    }
  }

  return {
    relativeDir: dir,
    recursive: true,
    maxDepth,
    truncated: truncated || queue.length > 0,
    entries,
  };
}

export function detectCommandRiskHints(command: string): string[] {
  const hints: string[] = [];
  if (
    /\brm\s+-[^\s]*r|\bdel\s+\/[sq]|\brd\s+\/s|remove-item[^\n]*-recurse|\brmdir\s+\/s/i.test(
      command,
    )
  ) {
    hints.push('递归删除');
  }
  if (
    /\bgit\s+(?:push|reset\s+--hard|clean\s+-[^\s]*f|checkout\s+--|branch\s+-D)\b/i.test(command)
  ) {
    hints.push('Git 破坏或推送');
  }
  if (/\b(?:curl|wget|iwr|invoke-webrequest)\b[^\n|]*\|\s*(?:sh|bash|pwsh|powershell|iex)\b/i.test(command)) {
    hints.push('远程脚本管道执行');
  }
  if (/\b(?:sudo|runas|chmod\s+777|reg\s+(?:add|delete)|set-executionpolicy)\b/i.test(command)) {
    hints.push('提权或系统配置修改');
  }
  return hints;
}
