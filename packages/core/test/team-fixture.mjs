import { randomUUID, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startDaemon } from '@hlhaya-porta/core';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { channel, client, end, folder, frame, policy, post, remove, upstream } from './util.mjs';
export const base = '/api/collaboration/teams';
export const hash = (s) => createHash('sha256').update(s).digest('hex');
export function teamClient(url, token) {
  const send = client(url, token);
  return async (route, init = {}) => {
    try {
      // Long Git/check operations can outlive an idle management connection; each assertion gets its own socket.
      return await send(route, { ...init, headers: { ...init.headers, connection: 'close' } });
    } catch (e) {
      const method = init.method ?? 'GET';
      const pathname = route.split('?')[0];
      throw Error(`Team fixture ${method} ${pathname} failed: ${e.cause?.code ?? e.message}`, { cause: e });
    }
  };
}
export async function setup(t, handler) {
  const dir = await folder(),
    repo = path.join(dir, 'engineering'),
    ui = path.join(dir, 'ui');
  const git = (cwd, ...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: 'pipe' }).trim();
  await mkdir(repo);
  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.name', 'Fixture');
  git(repo, 'config', 'user.email', 'fixture@example.invalid');
  for (const name of ['engineering', 'ui']) await mkdir(path.join(repo, name));
  await writeFile(path.join(repo, 'engineering', '.keep'), '');
  await writeFile(path.join(repo, 'ui', '.keep'), '');
  await writeFile(path.join(repo, '.gitattributes'), '* -text\n');
  await writeFile(path.join(repo, 'contract.md'), 'v1\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'seed');
  git(repo, 'worktree', 'add', '-b', 'ui', ui, 'HEAD');
  const calls = [];
  const remote = await upstream((res, req) => {
    calls.push(req.model);
    handler(res, req, calls);
  });
  const token = randomUUID(),
    settings = {
      trustedRoots: [repo, ui],
      databaseFile: path.join(dir, 'store.sqlite'),
      bootToken: token,
      checkProfiles: [
        { id: 'verify', label: 'check', program: process.execPath, args: ['-e', 'process.exit(0)'] },
      ],
      gateway: new RelayGateway(
        [{ ...channel('relay', remote.url), supportedModels: ['eng', 'design', 'review'] }],
        policy,
        async () => 'fixture',
      ),
    };
  let server = await startDaemon(settings),
    api = teamClient(server.url, token);
  t.after(async () => {
    await server.close();
    await remote.close();
    await remove(dir);
  });
  const first = (await api('/api/sessions', post({ workspacePath: repo }))).data.id,
    second = (await api('/api/sessions', post({ workspacePath: ui }))).data.id;
  const slot = (sessionId, dir, model) => ({
    sessionId,
    writablePaths: [dir],
    writableGlobs: [],
    requestedPaths: [],
    checks: ['verify'],
    writer: { channelId: 'relay', model },
    reviewer: { channelId: 'relay', model: 'review' },
  });
  const spec = {
    requestId: randomUUID(),
    title: 'two worktrees',
    instruction: 'Implement the assigned file.',
    sessionId: first,
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    maxCalls: 12,
    contractPaths: ['contract.md'],
    slots: { engineering: slot(first, 'engineering', 'eng'), ui: slot(second, 'ui', 'design') },
    owners: [],
  };
  const act = (id, kind, more = {}) => api(base + '/' + id + '/actions', post({ specRev: 1, kind, ...more }));
  async function wait(id, fn) {
    let card;
    const until = Date.now() + 30000;
    while (Date.now() < until) {
      card = (await api(base + '/' + id)).data;
      if (fn(card)) return card;
      await delay(40);
    }
    throw Error(JSON.stringify(card));
  }
  return {
    dir,
    repo,
    ui,
    spec,
    calls,
    act,
    wait,
    git,
    api: (...args) => api(...args),
    restart: async () => {
      await server.close();
      server = await startDaemon(settings);
      api = teamClient(server.url, token);
    },
  };
}
export function answer(res, result) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write(frame({ content: JSON.stringify(result) }));
  end(res);
}
export const accepted = { verdict: 'pass', reason: 'check passed' };
export const patch = (file, text = 'delivered\n') => ({ relativePath: file, text, expectedSha256: null });
