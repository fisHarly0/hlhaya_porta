import { createHash } from 'node:crypto';
import { redactSecrets } from '@hlhaya-porta/contracts';
import {
  isRichDocumentPath,
  MAX_WORKSPACE_DOC_BYTES,
  parseDocumentBytes,
  type CapabilityBus,
} from '@hlhaya-porta/capability-bus';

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

const ALLOWED_EXT = /\.(?:md|txt|ts|tsx|js|mjs|py|go|rs|json|pdf|docx|xlsx|pptx|html|htm|csv|tsv)$/i;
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
            const richDoc = isRichDocumentPath(entry.name);
            const bytes = await bus.workspace.readBytes(
              entry.relativePath,
              true,
              richDoc ? MAX_WORKSPACE_DOC_BYTES : MAX_DOC_BYTES,
            );
            if (!bytes || bytes.length === 0) continue;
            const sha256 = createHash('sha256').update(bytes).digest('hex');
            let text: string;
            if (richDoc) {
              const parsed = parseDocumentBytes(entry.relativePath, bytes, { maxChars: 46_000 });
              text = parsed.markdown.trim();
              if (!text) continue;
            } else {
              if (bytes.includes(0)) continue;
              text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
            }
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
const CODE_DECL_RE =
  /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|enum|def|fn|func|struct|const|let)\s+([A-Za-z0-9_]+)/;
const CODE_FILE_RE = /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|c|cpp|h|cs)$/i;

function scanLineBraceDelta(line: string, inBlockComment: boolean): { delta: number; inBlockComment: boolean } {
  let delta = 0;
  let block = inBlockComment;
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    const next = line[i + 1] ?? '';
    if (block) {
      if (ch === '*' && next === '/') {
        block = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (ch === '\\') {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      block = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '/') break;
    if (ch === '"' || ch === '\'' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') delta++;
    else if (ch === '}') delta--;
  }
  return { delta, inBlockComment: block };
}

export function chunkDocumentText(relativePath: string, rawText: string): RawDocChunk[] {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const isCodeFile = CODE_FILE_RE.test(relativePath);
  const isPython = /\.py$/i.test(relativePath);
  const chunks: RawDocChunk[] = [];
  let currentHeading = relativePath;
  let startLine = 1;
  let buffer: string[] = [];
  let bufferChars = 0;
  let braceDepth = 0;
  let inBlockComment = false;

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
    const trimmed = line.trim();
    const mdHeading = !isCodeFile ? HEADING_RE.exec(line) : null;
    const topLevelBoundary = !isCodeFile || isPython ? !/^\s/.test(line) : braceDepth === 0;
    const codeDecl = !mdHeading && topLevelBoundary ? CODE_DECL_RE.exec(trimmed) : null;

    if (mdHeading) {
      flush(lineNo - 1);
      currentHeading = mdHeading[2]!.trim();
      startLine = lineNo;
    } else if (codeDecl && (buffer.length >= 14 || (isCodeFile && topLevelBoundary && buffer.length >= 4))) {
      flush(lineNo - 1);
      currentHeading = `${relativePath} · ${codeDecl[1]}`;
      startLine = lineNo;
    } else if (
      bufferChars + line.length > CHUNK_MAX_CHARS ||
      (isCodeFile && !isPython && braceDepth === 0 && trimmed === '' && buffer.length >= 16) ||
      (!isCodeFile && buffer.length >= CHUNK_TARGET_LINES && trimmed === '') ||
      buffer.length >= CHUNK_TARGET_LINES * 2
    ) {
      flush(lineNo - 1);
      startLine = lineNo;
    }

    if (isCodeFile && !isPython) {
      const scan = scanLineBraceDelta(line, inBlockComment);
      braceDepth = Math.max(0, braceDepth + scan.delta);
      inBlockComment = scan.inBlockComment;
    }

    if (buffer.length === 0 && trimmed === '') {
      startLine = lineNo + 1;
      continue;
    }
    if (buffer.length === 0 && codeDecl && currentHeading === relativePath) {
      currentHeading = `${relativePath} · ${codeDecl[1]}`;
    }
    buffer.push(line);
    bufferChars += line.length + 1;
  }
  flush(lines.length);
  return chunks;
}
