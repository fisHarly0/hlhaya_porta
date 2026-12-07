import * as fs from 'node:fs/promises';
import path from 'node:path';
import type {
  WorkspaceFileMatch,
  WorkspaceSymbolKind,
  WorkspaceSymbolMatch,
} from '@hlhaya-porta/contracts';
import { decode, digest, limit } from './file-data.js';
import { isWorkspacePathAllowed, type Workspace } from './workspace.js';

export const SKIP_DIRS = new Set([
  '.git',
  '.aoci',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.next',
  '.nuxt',
  'out',
  'target',
  'vendor',
  '.venv',
  '__pycache__',
]);
const CODE_EXT = /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|md)$/i;
const CONTROL_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'else', 'try']);

export async function collectWorkspaceFiles(
  ws: Workspace,
  maxFiles = 5000,
  subDir = '',
  signal?: AbortSignal,
): Promise<string[]> {
  await ws.verify();
  const out: string[] = [];
  const startDir = subDir ? subDir.replaceAll('\\', '/').replace(/\/+$/, '') : '';
  if (startDir) {
    await ws.locate(startDir, { directory: true });
  }
  const queue: string[] = [startDir];

  while (queue.length > 0 && out.length < maxFiles) {
    signal?.throwIfAborted();
    const relDir = queue.shift()!;
    let absDir: string;
    try {
      absDir = relDir ? await ws.locate(relDir, { directory: true }) : ws.root;
    } catch {
      continue;
    }
    let dirHandle: Awaited<ReturnType<typeof fs.opendir>>;
    try {
      dirHandle = await fs.opendir(absDir);
    } catch {
      continue;
    }
    const subDirs: string[] = [];
    for await (const entry of dirHandle) {
      if (out.length >= maxFiles) break;
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) subDirs.push(rel);
      } else if (entry.isFile() && isWorkspacePathAllowed(rel)) {
        out.push(rel);
      }
    }
    subDirs.sort();
    queue.push(...subDirs);
  }
  return out.sort();
}

function fuzzyScore(candidate: string, query: string): number {
  if (!query) return 1;
  const low = candidate.toLowerCase();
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

export async function searchWorkspaceFiles(
  ws: Workspace,
  rawQuery: string,
  maxResults = 20,
): Promise<WorkspaceFileMatch[]> {
  const q = rawQuery.trim();
  const capped = Math.min(50, Math.max(1, Math.trunc(maxResults)));
  const all = await collectWorkspaceFiles(ws);
  const scored = all
    .map((rel) => ({ rel, score: fuzzyScore(rel, q) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.rel.localeCompare(b.rel))
    .slice(0, capped);

  const out: WorkspaceFileMatch[] = [];
  for (const { rel } of scored) {
    try {
      const bytes = await ws.readBytes(rel, true, limit);
      if (!bytes) continue;
      const decoded = decode(bytes);
      const totalLines = decoded.text.split(/\r\n|\r|\n/).length;
      out.push({ relativePath: rel, sha256: digest(bytes), totalLines });
    } catch {
      // 跳过二进制、超限或非 UTF-8 文件
    }
  }
  return out;
}

interface RawSymbol {
  name: string;
  kind: WorkspaceSymbolKind;
  startLine: number;
}

function extractRawSymbols(rel: string, lines: string[]): Array<RawSymbol & { endLine: number }> {
  const isMd = /\.md$/i.test(rel);
  const isTsJs = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/i.test(rel);
  const raw: RawSymbol[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (isMd) {
      const m = /^(#{1,3})\s+(.+?)\s*$/.exec(line);
      if (m) raw.push({ name: m[2]!.slice(0, 80), kind: 'heading', startLine: i + 1 });
      continue;
    }
    const tsFn = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/.exec(line);
    if (tsFn) {
      raw.push({ name: tsFn[1]!, kind: 'function', startLine: i + 1 });
      continue;
    }
    const tsClass = /^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(line);
    if (tsClass) {
      raw.push({ name: tsClass[1]!, kind: 'class', startLine: i + 1 });
      continue;
    }
    const tsIface = /^(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/.exec(line);
    if (tsIface) {
      raw.push({ name: tsIface[1]!, kind: 'interface', startLine: i + 1 });
      continue;
    }
    const tsType = /^(?:export\s+)?(?:type|enum)\s+([A-Za-z_$][\w$]*)\b/.exec(line);
    if (tsType) {
      raw.push({ name: tsType[1]!, kind: 'type', startLine: i + 1 });
      continue;
    }
    const tsConstFn =
      /^export\s+const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/.exec(
        line,
      );
    if (tsConstFn) {
      raw.push({ name: tsConstFn[1]!, kind: 'function', startLine: i + 1 });
      continue;
    }
    const pyGoRs =
      /^(?:def|class|func|pub\s+(?:async\s+)?fn|fn|pub\s+struct|struct|pub\s+trait|trait|impl(?:<[^>]+>)?)\s+([A-Za-z_]\w*)/.exec(
        line,
      );
    if (pyGoRs) {
      raw.push({
        name: pyGoRs[1]!,
        kind: line.startsWith('class') || line.includes('struct') || line.includes('trait') ? 'class' : 'function',
        startLine: i + 1,
      });
      continue;
    }
    if (isTsJs) {
      const classMethod =
        /^\s{2,4}(?:(?:public|private|protected|readonly|static|async|override)\s+)*(?:get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\([^;{]*\)\s*(?::\s*[^\n{]+)?\{/.exec(
          line,
        );
      if (classMethod && !CONTROL_KEYWORDS.has(classMethod[1]!)) {
        raw.push({ name: classMethod[1]!, kind: 'function', startLine: i + 1 });
      }
    }
  }

  return raw.map((sym, idx) => {
    const nextStart = raw[idx + 1]?.startLine ?? lines.length + 1;
    const rawEnd = Math.max(sym.startLine, nextStart - 1);
    const trimmedEnd = Math.min(rawEnd, sym.startLine + 79, lines.length);
    return { ...sym, endLine: trimmedEnd };
  });
}

export async function searchWorkspaceSymbols(
  ws: Workspace,
  rawQuery: string,
  maxResults = 20,
): Promise<WorkspaceSymbolMatch[]> {
  const q = rawQuery.trim();
  const capped = Math.min(50, Math.max(1, Math.trunc(maxResults)));
  const files = (await collectWorkspaceFiles(ws)).filter((f) => CODE_EXT.test(f));
  const candidates: Array<WorkspaceSymbolMatch & { score: number }> = [];

  for (const rel of files) {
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
    const lines = text.split(/\r\n|\r|\n/);
    const sha = digest(bytes);
    for (const sym of extractRawSymbols(rel, lines)) {
      const score = Math.max(fuzzyScore(sym.name, q), fuzzyScore(`${rel}:${sym.name}`, q) - 10);
      if (score > 0) {
        candidates.push({
          relativePath: rel,
          name: sym.name,
          kind: sym.kind,
          startLine: sym.startLine,
          endLine: sym.endLine,
          sha256: sha,
          score,
        });
      }
    }
  }

  return candidates
    .sort((a, b) => b.score - a.score || a.relativePath.localeCompare(b.relativePath) || a.startLine - b.startLine)
    .slice(0, capped)
    .map(({ score: _score, ...rest }) => rest);
}
