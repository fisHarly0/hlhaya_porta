import path from 'node:path';
import { createHash } from 'node:crypto';
import type {
  GitGraphSnapshot,
  GitSaveNode,
  GitChangedFile,
  GitCommitDetail,
  GitBranchLine,
} from '@hlhaya-porta/contracts';
import { Workspace, requireOk } from './workspace.js';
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
    private program = process.platform === 'win32'
      ? path.join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git/cmd/git.exe')
      : '/usr/bin/git',
  ) {}
  private run(args: string[], signal: AbortSignal) {
    return runProgram(
      this.program,
      ['--no-pager', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', ...args],
      this.ws.root,
      signal,
      2 * 1024 * 1024,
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
    const head = (await this.run(['rev-parse', '--verify', 'HEAD'], signal)).trim();
    const node = nodes(
      await this.run(['show', '-s', '-z', '--decorate=short', '--format=' + format, sha, '--'], signal),
      head,
    )[0];
    const body = (await this.run(['show', '-s', '--format=%b', sha, '--'], signal)).trimEnd();
    const base = ['diff-tree', '--root', '--no-commit-id', '-r', '-M', '--no-ext-diff', '--no-textconv'];
    const tree = [...(node.parents.length ? [node.parents[0]] : []), sha, '--'];
    const stats = (await this.run([...base, '--numstat', '-z', ...tree], signal)).split('\0');
    const counts = new Map<string, [number, number]>();
    for (let i = 0; i < stats.length && stats[i]; i++) {
      const match = stats[i].match(/^(\d+|-)\t(\d+|-)\t([\s\S]*)$/);
      if (!match) continue;
      const name = match[3] || stats[(i += 2)];
      counts.set(name, [Number(match[1]) || 0, Number(match[2]) || 0]);
    }
    const names = (await this.run([...base, '--name-status', '-z', ...tree], signal)).split('\0');
    const files: GitChangedFile[] = [];
    for (let i = 0; names[i]; ) {
      const kind = names[i++][0];
      let name = names[i++];
      if (kind === 'R') name = names[i++];
      const [additions, deletions] = counts.get(name) ?? [0, 0];
      files.push({
        path: name,
        status: kind === 'R' ? 'renamed' : kind === 'A' ? 'added' : kind === 'D' ? 'deleted' : 'modified',
        additions,
        deletions,
      });
    }
    return { node, body, files };
  }
}
