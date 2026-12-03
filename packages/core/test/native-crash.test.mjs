import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, writeFile, readFile, realpath } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { startMediaMock } from '../../media-channels/test/mock.mjs';
import { folder, remove } from './util.mjs';

const worker = fileURLToPath(new URL('./native-crash-worker.mjs', import.meta.url));
async function fixture(t, cut) {
  const dir = await folder();
  t.after(() => remove(dir));
  const repo = path.join(dir, 'repo');
  await mkdir(repo);
  await writeFile(path.join(repo, 'readme.txt'), '005 recovery fixture\n');
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        '-c',
        'commit.gpgSign=false',
        ...args,
      ],
      { cwd: repo, windowsHide: true, stdio: 'pipe' },
    );
  git('init', '-b', 'main');
  git('add', '--', 'readme.txt');
  git('commit', '-m', 'baseline');
  const upstream = await startMediaMock();
  t.after(upstream.close);
  const channels = ['A', 'B', 'C'].map((id) => ({
    id,
    name: id,
    kind: id === 'A' ? 'image' : 'video',
    driver: 'local-mock',
    endpointUrl: upstream.endpoint(id),
    enabled: true,
    supportedModels: [id + '-model'],
  }));
  const targets = (id) => [{ channelId: id, model: id + '-model' }];
  const source = {
    id: 'storyboard',
    capability: 'image',
    targets: targets('A'),
    materials: [],
    width: 12,
    height: 8,
    maxCalls: 1,
  };
  const clip = {
    id: 'clip',
    capability: 'video',
    targets: targets('B'),
    materials: [{ kind: 'output', sourceStepId: 'storyboard', role: 'first_frame' }],
    seconds: 5,
    maxCalls: 1,
  };
  const spec = {
    requestId: randomUUID(),
    sessionId: randomUUID(),
    instruction: '本机生成测试分镜',
    writableDirs: [],
    checks: [],
    contractPaths: [],
    maxCalls: cut === 'between' ? 2 : 1,
    expiresAt: new Date(Date.now() + 300000).toISOString(),
    steps: cut === 'between' ? [source, clip] : [source],
  };
  await writeFile(path.join(dir, 'config.json'), JSON.stringify({ spec, channels }));
  return { dir, repo: await realpath(repo), upstream };
}
function launch(t, dir, mode, cut) {
  const proc = spawn(process.execPath, [worker, dir, mode, cut], {
    cwd: dir,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let logs = '';
  for (const pipe of [proc.stdout, proc.stderr])
    pipe.on('data', (b) => {
      logs = (logs + b).slice(-12000);
    });
  const end = new Promise((resolve, reject) => {
    proc.once('error', reject);
    proc.once('close', (code, signal) => resolve({ code, signal }));
  });
  t.after(async () => {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
    await end;
  });
  return {
    proc,
    end,
    async cleanExit() {
      const timer = setTimeout(() => proc.kill('SIGKILL'), 15000);
      try {
        const result = await end;
        assert.equal(result.code, 0, logs);
      } finally {
        clearTimeout(timer);
      }
    },
    log: () => logs,
  };
}
async function marker(dir, name) {
  return JSON.parse(await readFile(path.join(dir, name + '.json'), 'utf8'));
}
async function barrier(dir, app) {
  const end = Date.now() + 15000;
  while (Date.now() < end) {
    try {
      return await marker(dir, 'barrier');
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    if (app.proc.exitCode !== null || app.proc.signalCode !== null) break;
    await delay(15);
  }
  throw Error('未到达落库断点 ' + app.log());
}
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    if (e.code === 'ESRCH') return false;
    throw e;
  }
}
async function gone(pid) {
  for (let i = 0; i < 160; i++) {
    if (!alive(pid)) return;
    await delay(25);
  }
  assert.fail('本次进程仍在运行 ' + pid);
}

for (const cut of ['launching', 'registered', 'between'])
  test('real daemon loss at durable ' + cut + ' barrier', async (t) => {
    const { dir, repo, upstream } = await fixture(t, cut);
    const app = launch(t, dir, 'crash', cut),
      point = await barrier(dir, app);
    assert.equal(point.daemonPid, app.proc.pid);
    assert.equal(point.root, repo);
    const db = new DatabaseSync(path.join(dir, 'core.sqlite'), { readOnly: true });
    let durable;
    try {
      durable = JSON.parse(db.prepare('SELECT body FROM native_tasks WHERE id=?').get(point.id).body);
    } finally {
      db.close();
    }

    const a = durable.attempts[0];
    assert.equal(a.instanceId, point.attempt.instanceId);
    assert.equal(a.workspaceKey, durable.workspaceKey);
    assert.equal(a.idempotencyKey, point.attempt.idempotencyKey);
    assert.ok(point.events.includes('launching'));
    if (cut === 'launching') {
      assert.equal(a.owner, undefined);
      assert.ok(!point.events.includes('worker_registered'));
    } else {
      assert.ok(point.events.includes('worker_registered'));
      assert.equal(a.owner.parentPid, app.proc.pid);
      assert.equal(a.owner.attemptId, a.id);
      assert.equal(a.owner.instanceId, a.instanceId);
      assert.equal(a.owner.root, repo);
      assert.equal(a.owner.workspaceIdentity, point.workspaceIdentity);
      assert.ok(Number.isFinite(Date.parse(a.owner.startedAt)));
      assert.ok(alive(a.owner.pid));
    }
    assert.deepEqual(
      upstream.submissions.map((s) => s.channelId),
      cut === 'between' ? ['A'] : [],
    );
    assert.ok(app.proc.kill('SIGKILL'));
    const stopped = await app.end;
    assert.ok(stopped.signal || stopped.code !== 0);
    await gone(point.daemonPid);
    if (a.owner) await gone(a.owner.pid);
    const restart = launch(t, dir, 'recover', cut);
    await restart.cleanExit();
    const report = await marker(dir, 'recovered');
    assert.deepEqual(
      upstream.submissions.map((s) => s.channelId),
      cut === 'between' ? ['A'] : [],
    );
    if (cut === 'between') {
      assert.equal(report.state, 'paused');
      assert.deepEqual([report.budget.held, report.budget.spent], [0, 1]);
      const resume = launch(t, dir, 'resume', cut);
      await resume.cleanExit();
      const final = await marker(dir, 'resumed');
      assert.equal(final.state, 'passed');
      assert.deepEqual(
        upstream.submissions.map((s) => s.channelId),
        ['A', 'B'],
      );
      for (const pid of final.workerPids) await gone(pid);
      t.diagnostic(
        '两步间暂停与显式继续 ' +
          JSON.stringify({
            killed: point.daemonPid,
            recovered: report.daemonPid,
            resumed: resume.proc.pid,
            workers: final.workerPids,
            postA: 1,
            postB: 1,
            postC: 0,
            spent: final.budget.spent,
          }),
      );
    } else {
      assert.equal(report.state, 'dispatch_uncertain');
      assert.equal(report.idempotencyKey, a.idempotencyKey);
      assert.deepEqual(report.owner, a.owner);
      assert.equal(report.events.filter((e) => e === 'launching').length, 1);
      assert.equal(report.events.filter((e) => e === 'user_settlement').length, 1);
      t.diagnostic(
        '恢复冻结与显式上界核销 ' +
          JSON.stringify({
            cut,
            killed: point.daemonPid,
            recovered: report.daemonPid,
            worker: a.owner?.pid ?? null,
            heldBefore: report.budget.held,
            spentAfter: report.settled.spent,
            posts: upstream.submissions.length,
          }),
      );
    }
    await gone(report.daemonPid);
  });
