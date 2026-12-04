import { createHash } from 'node:crypto';
import { redactSecrets } from '@hlhaya-porta/contracts';
import type { CapabilityBus } from '@hlhaya-porta/capability-bus';

export interface ScannedWorkspaceDoc {
  relativePath: string;
  sha256: string;
  text: string;
}

export interface RawDocChunk {
  startLine: number;
  endLine: number;
  heading: string;
  content: string;
}

const ALLOWED_EXT = /\.(?:md|txt|ts|tsx|js|mjs|py|go|rs|json)$/i;
const SKIP_DIRS = new Set(['node_modules', '.git', '.aoci', 'dist', 'build', '.next', 'coverage']);
const MAX_DOC_BYTES = 512 * 1024;
const MAX_SCAN_FILES = 600;
const CHUNK_TARGET_LINES = 28;
const CHUNK_MAX_CHARS = 1800;

export function normalizeFolderInput(raw: string): string {
  const trimmed = raw.trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
  if (!trimmed || trimmed === '.') return '';
  if (
    trimmed
      .split('/')
      .some((seg) => !seg || seg === '.' || seg === '..' || SKIP_DIRS.has(seg) || seg.startsWith('.env'))
  ) {
    throw new Error('INVALID_KNOWLEDGE_FOLDER');
  }
  return trimmed;
}

export async function scanAuthorizedFolders(
  bus: CapabilityBus,
  folders: string[],
): Promise<ScannedWorkspaceDoc[]> {
  const normalized = [...new Set(folders.map(normalizeFolderInput))];
  const visitedDirs = new Set<string>();
  const foundFiles = new Map<string, ScannedWorkspaceDoc>();

  async function walk(dir: string) {
    if (visitedDirs.has(dir) || foundFiles.size >= MAX_SCAN_FILES) return;
    visitedDirs.add(dir);
    let cursor: string | undefined;
    for (;;) {
      let page;
      try {
        page = await bus.workspace.listDirectory(dir, cursor, 200);
      } catch {
        return;
      }
      for (const entry of page.entries) {
        if (foundFiles.size >= MAX_SCAN_FILES) return;
        if (entry.kind === 'directory') {
          if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
          await walk(entry.relativePath);
        } else if (entry.kind === 'file' && ALLOWED_EXT.test(entry.name)) {
          if (foundFiles.has(entry.relativePath)) continue;
          try {
            const bytes = await bus.workspace.readBytes(entry.relativePath, true, MAX_DOC_BYTES);
            if (!bytes || bytes.length === 0 || bytes.includes(0)) continue;
            const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
            const sha256 = createHash('sha256').update(bytes).digest('hex');
            foundFiles.set(entry.relativePath, { relativePath: entry.relativePath, sha256, text });
          } catch {
            // Skip unreadable, oversized, or non-UTF8 files safely
          }
        }
      }
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
  }

  for (const folder of normalized) {
    await walk(folder);
  }
  return [...foundFiles.values()].sort((a, b) =>
    a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0,
  );
}

const HEADING_RE = /^(#{1,4})\s+(.+?)\s*$/;
const CODE_DECL_RE = /^(?:export\s+)?(?:async\s+)?(?:function|class|interface|type|def|fn|func|struct)\s+([A-Za-z0-9_]+)/;

export function chunkDocumentText(relativePath: string, rawText: string): RawDocChunk[] {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const chunks: RawDocChunk[] = [];
  let currentHeading = relativePath;
  let startLine = 1;
  let buffer: string[] = [];
  let bufferChars = 0;

  function flush(endLine: number) {
    if (buffer.length === 0) return;
    const joined = redactSecrets(buffer.join('\n').trim()).text;
    buffer = [];
    bufferChars = 0;
    if (!joined) return;
    chunks.push({
      startLine,
      endLine: Math.max(startLine, endLine),
      heading: redactSecrets(currentHeading).text.slice(0, 160),
      content: joined.slice(0, CHUNK_MAX_CHARS),
    });
  }

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const line = lines[i]!;
    const mdHeading = HEADING_RE.exec(line);
    const codeDecl = !mdHeading ? CODE_DECL_RE.exec(line) : null;

    if (mdHeading) {
      flush(lineNo - 1);
      currentHeading = mdHeading[2]!.trim();
      startLine = lineNo;
    } else if (codeDecl && buffer.length >= 10) {
      flush(lineNo - 1);
      currentHeading = `${relativePath} · ${codeDecl[1]}`;
      startLine = lineNo;
    } else if (
      (buffer.length >= CHUNK_TARGET_LINES && line.trim() === '') ||
      buffer.length >= CHUNK_TARGET_LINES * 2 ||
      bufferChars + line.length > CHUNK_MAX_CHARS
    ) {
      flush(lineNo - 1);
      startLine = lineNo;
    }

    if (buffer.length === 0 && line.trim() === '') {
      startLine = lineNo + 1;
      continue;
    }
    buffer.push(line);
    bufferChars += line.length + 1;
  }
  flush(lines.length);
  return chunks;
}
