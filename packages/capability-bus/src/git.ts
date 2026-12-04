import path from 'node:path';
import { gitProgram } from './git-program.js';
import { createHash } from 'node:crypto';
import type {
  GitGraphSnapshot,
  GitSaveNode,
  GitCommitDetail,
  GitBranchLine,
  GitContextTarget,
} from '@hlhaya-porta/contracts';
import { Workspace, requireOk } from './workspace.js';
import { commitFiles } from './git-patch.js';
import { GitFiles } from './git-files.js';
import { readRedactedGitContext } from './git-context.js';
import type { MutationHooks } from './file-data.js';
import { runProgram } from './process.js';
const format = '%H%x00%P%x00%s%x00%an%x00%aI%x00%D';
function nodes(raw: string, head: string): GitSaveNode[] {
  const v = raw.split('\0'),
    out: GitSaveNode[] = [];
  for (let i = 0; i + 5 < v.length; i += 6) {
    const [sha, parents, subject, authorName, authoredAt, refs] = v.slice(i, i + 6);
    out.push({
      sha,
      shortSha: sha.slice(0, 8),
      parents: parents.split(' ').filter(Boolean),
      subject,
      authorName,
      authoredAt,
      refs: refs.split(', ').filter(Boolean),
      isHead: sha === head,
    });
  }
  return out;
}
export class GitReader {
  constructor(
    private ws: Workspace,
    private program = gitProgram,
  ) {}
  private run(args: string[], signal: AbortSignal, byteLimit = 2 * 1024 * 1024) {
    return runProgram(
      this.program,
      [
        '--no-pager',
        '--no-replace-objects',
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.untrackedCache=false',
        ...args,
      ],
      this.ws.root,
      signal,
      byteLimit,
      true,
    );
  }
  private async root(signal: AbortSignal) {
    await this.ws.verify();
    requireOk(
      path.relative(this.ws.root, (await this.run(['rev-parse', '--show-toplevel'], signal)).trim()) === '',
      'NOT_WORKSPACE_REPO',
    );
  }
  private get files() {
    return new GitFiles(this.ws, this.program, this.run.bind(this));
  }
  async workingDiff(file: string, signal: AbortSignal = new AbortController().signal) {
    await this.root(signal);
    return this.files.workingDiff(file, signal);
  }
  async contextDiff(target: GitContextTarget, signal: AbortSignal = new AbortController().signal) {
    await this.root(signal);
    return readRedactedGitContext(this.ws, this.run.bind(this), target, signal);
  }
  async previewRestore(file: string, sha: string, signal: AbortSignal = new AbortController().signal) {
    await this.root(signal);
    return this.files.previewRestore(file, sha, signal);
  }
  async restoreFile(
    file: string,
    sha: string,
    expected: string | null,
    hooks?: MutationHooks,
    signal: AbortSignal = new AbortController().signal,
  ) {
    await this.root(signal);
    return this.files.restoreFile(file, sha, expected, hooks, signal);
  }
  async changedFileCount(signal: AbortSignal) {
    await this.root(signal);
    const changes = await this.run(['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--no-renames'], signal);
    return changes.split('\0').filter(Boolean).length;
  }
  async currentBranch(signal: AbortSignal = new AbortController().signal) {
    await this.root(signal);
    return (await this.run(['branch', '--show-current'], signal)).trim();
  }
  async history(
    limit = 50,
    cursor?: string,
    signal: AbortSignal = new AbortController().signal,
  ): Promise<GitGraphSnapshot> {
    await this.root(signal);
    requireOk(Number.isInteger(limit) && limit >= 1 && limit <= 100, 'INVALID_PAGE');
    const branch = (await this.run(['branch', '--show-current'], signal)).trim();
    const tips = await this.run(
      ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(worktreepath)'],
      signal,
    );
    let head = '';
    try {
      head = (await this.run(['rev-parse', '--verify', 'HEAD'], signal)).trim();
    } catch (e) {
      if (signal.aborted || !branch || tips.includes('refs/heads/' + branch + '\0')) throw e;
    }
    const revision = createHash('sha256')
      .update(JSON.stringify([this.ws.root, branch, head, tips]))
      .digest('hex');
    let skip = 0;
    if (cursor) {
      const [rev, n] = cursor.split('.');
      requireOk(rev === revision && /^\d{1,8}$/.test(n) && cursor === rev + '.' + n, 'STALE_CURSOR');
      skip = Number(n);
    }
    const refs: GitBranchLine[] = tips
      .split('\n')
      .filter(Boolean)
      .filter((s) => s.startsWith('refs/heads/'))
      .map((row) => {
        const [ref, sha, wt] = row.split('\0'),
          name = ref.slice(11);
        return {
          name,
          kind: ['main', 'master'].includes(name) ? 'main' : wt ? 'experiment' : 'other',
          headSha: sha,
          isCurrent: name === branch,
          worktreePath: wt || undefined,
        };
      });
    const raw =
      head || tips
        ? await this.run(
            [
              'log',
              '--all',
              ...(head ? ['HEAD'] : []),
              '--topo-order',
              '--decorate=short',
              '-z',
              '--format=' + format,
              '--max-count=' + String(limit + 1),
              '--skip=' + skip,
              '--',
            ],
            signal,
          )
        : '';
    const page = nodes(raw, head),
      hasMore = page.length > limit;
    const files = (
      await this.run(
        ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=all'],
        signal,
      )
    ).split('\0');
    let stagedCount = 0,
      unstagedCount = 0,
      untrackedCount = 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (!f) continue;
      if (f.startsWith('??')) untrackedCount++;
      else {
        if (f[0] !== ' ') stagedCount++;
        if (f[1] !== ' ') unstagedCount++;
        if (/[RC]/.test(f.slice(0, 2))) i++;
      }
    }
    const isClean = !(stagedCount + unstagedCount + untrackedCount);
    return {
      repoRoot: this.ws.root,
      revision,
      currentBranch: branch,
      headSha: head,
      branches: refs,
      nodes: page.slice(0, limit),
      hasMore,
      nextCursor: hasMore ? revision + '.' + (skip + limit) : undefined,
      guard: {
        observedHeadSha: head,
        isClean,
        stagedCount,
        unstagedCount,
        untrackedCount,
        blocksBranchCheckoutOrReset: !isClean,
      },
    };
  }
  async detail(sha: string, signal: AbortSignal = new AbortController().signal): Promise<GitCommitDetail> {
    await this.root(signal);
    requireOk(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(sha), 'INVALID_COMMIT');
    requireOk((await this.run(['cat-file', '-t', sha], signal)).trim() === 'commit', 'INVALID_COMMIT');
    const head = (await this.run(['rev-parse', '--verify', 'HEAD'], signal)).trim();
    const node = nodes(
      await this.run(['show', '-s', '-z', '--decorate=short', '--format=' + format, sha, '--'], signal),
      head,
    )[0];
    const body = (await this.run(['show', '-s', '--format=%b', sha, '--'], signal)).trimEnd();
    const tree = [...node.parents.slice(0, 1), sha, '--'];
    const files = await commitFiles(tree, this.run.bind(this), signal);
    return { node, body, files };
  }
}
