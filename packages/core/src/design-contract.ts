import { createHash } from 'node:crypto';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { DesignContractSummary } from '@hlhaya-porta/contracts';

const MAX_DESIGN_MD_BYTES = 128 * 1024;
const MAX_INJECTION_CHARS = 1200;
const CANDIDATES: Array<'DESIGN.md' | '.porta/DESIGN.md'> = ['DESIGN.md', '.porta/DESIGN.md'];

async function readSafeRegularFileInsideRoot(
  workspaceRoot: string,
  relCandidate: 'DESIGN.md' | '.porta/DESIGN.md',
): Promise<Buffer | null> {
  const realRoot = await realpath(workspaceRoot).catch(() => '');
  if (!realRoot) return null;
  if (relCandidate.includes('/')) {
    const subDir = path.join(realRoot, path.dirname(relCandidate));
    const dirInfo = await lstat(subDir).catch(() => null);
    if (!dirInfo || !dirInfo.isDirectory() || dirInfo.isSymbolicLink()) return null;
  }
  const target = path.join(realRoot, relCandidate);
  const st = await lstat(target).catch(() => null);
  if (!st || !st.isFile() || st.isSymbolicLink() || st.size > MAX_DESIGN_MD_BYTES) {
    return null;
  }
  const realTarget = await realpath(target).catch(() => '');
  if (!realTarget) return null;
  const rel = path.relative(realRoot, realTarget);
  if (!rel || path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep)) {
    return null;
  }
  const fd = await open(realTarget, 'r');
  try {
    const fdStat = await fd.stat();
    if (!fdStat.isFile() || fdStat.size > MAX_DESIGN_MD_BYTES) return null;
    const buf = Buffer.alloc(fdStat.size);
    let offset = 0;
    while (offset < buf.length) {
      const { bytesRead } = await fd.read(buf, offset, buf.length - offset, offset);
      if (bytesRead <= 0) break;
      offset += bytesRead;
    }
    return buf.subarray(0, offset);
  } finally {
    await fd.close();
  }
}

export async function loadWorkspaceDesignContract(
  workspaceRoot: string,
): Promise<DesignContractSummary | null> {
  for (const rel of CANDIDATES) {
    const bytes = await readSafeRegularFileInsideRoot(workspaceRoot, rel);
    if (!bytes) continue;
    const raw = bytes.toString('utf8');
    const sha256 = createHash('sha256').update(bytes).digest('hex');

    const hexMatches = raw.match(/#[0-9a-fA-F]{6}\b/g) ?? [];
    const colors = [...new Set(hexMatches.map((c) => c.toLowerCase()))].slice(0, 10);

    const fonts: string[] = [];
    for (const line of raw.split(/\r?\n/)) {
      if (/(?:font|字体|typography)/i.test(line)) {
        const cleaned = line
          .replace(/^[-*#\s>]+/, '')
          .trim()
          .slice(0, 80);
        if (cleaned && fonts.length < 4) fonts.push(cleaned);
      }
    }

    const radiusMatch = /(?:radius|圆角)[^\n:：]*[:：]\s*([^\n]{1,60})/i.exec(raw);
    const motionMatch = /(?:motion|animation|动效)[^\n:：]*[:：]\s*([^\n]{1,80})/i.exec(raw);

    const summaryLines = [
      `[WORKSPACE DESIGN CONTRACT · ${rel}]`,
      colors.length > 0 ? `品牌色板令牌: ${colors.join(', ')}` : '',
      fonts.length > 0 ? `排版字体规范: ${fonts.join(' | ')}` : '',
      radiusMatch?.[1] ? `圆角曲率: ${radiusMatch[1].trim()}` : '',
      motionMatch?.[1] ? `动效克制准则: ${motionMatch[1].trim()}` : '',
      `摘录: ${raw.replace(/\s+/g, ' ').trim().slice(0, 650)}`,
    ].filter(Boolean);

    const promptInjectionBlock = summaryLines.join('\n').slice(0, MAX_INJECTION_CHARS);
    return {
      sourcePath: rel,
      sha256,
      colors,
      fonts,
      ...(radiusMatch?.[1] ? { radiusHint: radiusMatch[1].trim() } : {}),
      ...(motionMatch?.[1] ? { motionRule: motionMatch[1].trim() } : {}),
      promptInjectionBlock,
    };
  }
  return null;
}
