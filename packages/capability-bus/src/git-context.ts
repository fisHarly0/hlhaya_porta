import { createHash } from 'node:crypto';
import { redactSecrets, type GitContextTarget } from '@hlhaya-porta/contracts';
import { isWorkspacePathAllowed, type Workspace } from './workspace.js';

const MAX_CONTEXT_BYTES = 48 * 1024;

function filterAllowedDiffSections(rawPatch: string): string {
  if (!rawPatch.trim()) return '';
  const chunks = rawPatch.split(/(?=^diff --git )/m);
  const kept: string[] = [];

  for (const chunk of chunks) {
    if (!chunk.startsWith('diff --git ')) {
      kept.push(chunk);
      continue;
    }
    const header = /^diff --git a\/(.+?) b\/(.+?)$/m.exec(chunk);
    const pathA = header?.[1] ?? '';
    const pathB = header?.[2] ?? '';
    if (
      (pathA && !isWorkspacePathAllowed(pathA)) ||
      (pathB && !isWorkspacePathAllowed(pathB))
    ) {
      continue;
    }
    kept.push(chunk);
  }

  return kept.join('');
}

export async function readRedactedGitContext(
  ws: Workspace,
  runGit: (args: string[], signal: AbortSignal, byteLimit?: number) => Promise<string>,
  target: GitContextTarget,
  signal: AbortSignal = new AbortController().signal,
): Promise<{ target: GitContextTarget; summary: string; redactedPatch: string; sha256: string }> {
  await ws.verify();
  let raw = '';
  let label = '';

  if (target === 'unstaged') {
    label = '工作树未暂存变更 (@git:unstaged)';
    raw = await runGit(['--no-optional-locks', 'diff', '--no-ext-diff', '--unified=3', '--'], signal, 256 * 1024);
  } else if (target === 'staged') {
    label = '暂存区变更 (@git:staged)';
    raw = await runGit(
      ['--no-optional-locks', 'diff', '--cached', '--no-ext-diff', '--unified=3', '--'],
      signal,
      256 * 1024,
    );
  } else {
    label = '最近一次提交 (@git:head)';
    raw = await runGit(
      ['show', '--no-ext-diff', '--stat', '--patch', '--unified=3', '--max-count=1', 'HEAD', '--'],
      signal,
      256 * 1024,
    ).catch(() => '');
  }

  const allowedOnly = filterAllowedDiffSections(raw);
  const scrubbed = redactSecrets(allowedOnly).text.trim();
  const clipped =
    Buffer.byteLength(scrubbed, 'utf8') > MAX_CONTEXT_BYTES
      ? scrubbed.slice(0, MAX_CONTEXT_BYTES) + '\n…[Diff 超长已安全截断]'
      : scrubbed;
  const body = clipped || '（当前范围内无受控可公开变更）';
  const sha256 = createHash('sha256').update(body, 'utf8').digest('hex');

  return {
    target,
    summary: label,
    redactedPatch: body,
    sha256,
  };
}
