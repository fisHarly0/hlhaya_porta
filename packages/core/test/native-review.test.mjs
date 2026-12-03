import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startDaemon } from '@hlhaya-porta/core';
import { NativeLedger } from '../dist/native-ledger.js';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { channel, client, end, folder, frame, policy, post, remove, upstream } from './util.mjs';

const tasks = '/api/collaboration/tasks';
const body = 'Only the assigned writer generated this line.\n';
const hash = (value) => createHash('sha256').update(value).digest('hex');
const accepted = { verdict: 'pass', reason: '独立复核已查验授权的登记检查摘要' };
function reply(res, value) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write(frame({ content: JSON.stringify(value) }));
  end(res);
}
async function eventually(check, label) {
  const until = Date.now() + 15000;
  while (Date.now() < until) {
    const data = await check();
    if (data) return data;
    await delay(35);
  }
  assert.fail('等待超时 ' + label);
}
async function environment(t, respond = (res) => reply(res, accepted), options = {}) {
  const dir = await folder(),
    root = path.join(dir, 'repo'),
    dbFile = path.join(dir, 'tasks.sqlite');
  let daemon, remote, sqlite;
  t.after(async () => {
    try {
      await daemon?.close();
    } finally {
      try {
        await remote?.close();
      } finally {
        sqlite?.close();
        await remove(dir);
      }
    }
  });
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args],
      {
        cwd: root,
        windowsHide: true,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    ).trimEnd();
  await mkdir(path.join(root, 'src'), { recursive: true });
  const put = (name, bytes) => writeFile(path.join(root, name), bytes);
  const read = (name) => readFile(path.join(root, name), 'utf8');
  git('init', '-b', 'main');
  git('config', '--local', 'user.name', 'Fixture');
  git('config', '--local', 'user.email', 'fixture@example.invalid');
  await put('.gitattributes', '* -text\n');
  await put('.gitignore', 'runtime-contract.txt\n');
  await put('runtime-contract.txt', 'runtime-v1\n');
  await put('contract.txt', 'version one\n');
  await put('stable.txt', 'original\n');
  git('add', '.');
  git('commit', '-m', 'Original contract');
  await options.prepare?.({ git, put });
  const counter = path.join(dir, 'check-invocations');
  const script = path.join(dir, 'profile.cjs');
  await writeFile(
    script,
    'require("node:fs").appendFileSync(' + JSON.stringify(counter) + ',String(process.pid)+"\\n");',
  );
  remote = await upstream((res, req) => {
    if (req.model === 'writer')
      reply(res, {
        relativePath: 'src/result.txt',
        expectedSha256: options.expectedSha256 ?? null,
        text: body,
      });
    else respond(res, req);
  });
  const token = randomUUID();
  daemon = await startDaemon({
    trustedRoots: [root],
    databaseFile: dbFile,
    bootToken: token,
    checkProfiles: [{ id: 'verify', label: '登记检查', program: process.execPath, args: [script] }],
    gateway: new RelayGateway(
      [
        {
          ...channel('a', remote.url),
          supportedModels: ['writer', 'reviewer'],
          timeouts: { ttftTimeoutMs: 30000, idleChunkTimeoutMs: 30000, totalTimeoutMs: 60000 },
        },
      ],
      policy,
      async () => 'fixture',
    ),
  });
  sqlite = new DatabaseSync(dbFile, { readOnly: true });
  const api = client(daemon.url, token);
  const session = (await api('/api/sessions', post({ workspacePath: root }))).data;
  const spec = {
    requestId: randomUUID(),
    sessionId: session.id,
    instruction: '完成文件并由只读复核位查验',
    writableDirs: ['src'],
    contractPaths: ['contract.txt', 'runtime-contract.txt'],
    checks: ['verify'],
    maxCalls: 5,
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    steps: [
      {
        id: 'write',
        capability: 'code',
        targets: [{ channelId: 'a', model: 'writer' }],
        materials: [],
        maxCalls: 2,
      },
      {
        id: 'review',
        capability: 'review',
        targets: [{ channelId: 'a', model: 'reviewer' }],
        materials: [{ kind: 'check', sourceStepId: 'write' }],
        maxCalls: 2,
      },
    ],
  };
  const create = await api(tasks, post(spec));
  assert.ok(create.ok, JSON.stringify(create));
  const id = create.data.id;
  const detail = async () => (await api(tasks + '/' + id)).data;
  const stored = () => JSON.parse(sqlite.prepare('SELECT body FROM native_tasks WHERE id=?').get(id).body);
  const act = (kind, extra = {}) => api(tasks + '/' + id + '/actions', post({ kind, specRev: 1, ...extra }));
  options.beforeStart?.({ id, git });
  assert.ok((await act('start')).ok);
  async function state(status) {
    return eventually(async () => {
      const t = await detail();
      return t.status === status && t;
    }, status);
  }
  async function accept() {
    const r = await state('passed');
    const result = await act('accept');
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.data.status, 'accepted');
    assert.equal(r.deliveries.length, 1);
    return r.deliveries[0];
  }
  return { root, spec, git, put, read, detail, stored, act, state, accept, counter, remote };
}

for (const [mode, value] of [
  [
    '文件提案',
    { relativePath: 'src/result.txt', expectedSha256: hash(body), text: 'Unexpected review replacement.\n' },
  ],
  ['登记命令', { toolName: 'propose_check', args: { profileId: 'verify' } }],
]) {
  test('只读复核返回' + mode + '时保留原文件且登记检查只运行一次', async (t) => {
    const f = await environment(t, (res) => reply(res, value));
    const task = await f.state('paused');
    assert.equal(task.reason, 'READ_ONLY_REVIEW');
    assert.equal(task.attempts[1].status, 'rejected');
    assert.deepEqual(
      f.remote.requests.map((r) => r.model),
      ['writer', 'reviewer'],
    );
    assert.equal(f.remote.requests[1].tools, undefined);
    assert.equal(await f.read('src/result.txt'), body);
    assert.equal(f.git('status', '--porcelain'), '');
    assert.equal(f.git('rev-list', '--count', 'HEAD'), '2');
    assert.match(await readFile(f.counter, 'utf8'), /^\d+\n$/);
    assert.deepEqual(f.stored().deliveries, []);
  });
}

const modifications = {
  HEAD: async (f) => {
    f.git('commit', '--allow-empty', '-m', 'Independent empty commit');
    assert.equal(f.git('status', '--porcelain'), '');
  },
  暂存区: async (f) => {
    await f.put('stable.txt', 'staged only\n');
    f.git('add', 'stable.txt');
    assert.equal(f.git('status', '--porcelain'), 'M  stable.txt');
  },
  未暂存文件: async (f) => {
    await f.put('stable.txt', 'unstaged only\n');
    assert.equal(f.git('status', '--porcelain'), ' M stable.txt');
  },
  未跟踪文件: async (f) => {
    await f.put('new.txt', 'untracked only\n');
    assert.equal(f.git('status', '--porcelain'), '?? new.txt');
  },
  实际契约字节: async (f) => {
    await f.put('runtime-contract.txt', 'runtime-v2\n');
    assert.equal(f.git('status', '--porcelain'), '');
  },
};
for (const [kind, modify] of Object.entries(modifications)) {
  test('已认可交付因' + kind + '独立变化失效，保留原结论且无需重复模型调用', async (t) => {
    const f = await environment(t);
    const before = await f.accept();
    assert.equal(before.deliveryCommit, f.git('rev-parse', 'HEAD'));
    assert.equal(f.stored().status, 'accepted');
    await modify(f);
    if (kind !== 'HEAD') assert.equal(f.git('rev-parse', 'HEAD'), before.deliveryCommit);
    // 交替从读取与接收进入。接收先行时，直接读取 SQLite 来证明它自己执行了重验。
    if (['HEAD', '暂存区', '实际契约字节'].includes(kind)) {
      const denied = await f.act('accept');
      assert.equal(denied.error.code, 'DELIVERY_NOT_CURRENT');
      assert.equal(f.stored().status, 'stale');
    } else assert.equal((await f.detail()).status, 'stale');
    const stale = await f.detail();
    assert.equal(stale.status, 'stale');
    assert.equal(stale.reason, 'DELIVERY_CHANGED');
    assert.equal((await f.act('accept')).ok, false);
    assert.deepEqual(f.stored().deliveries, [before]);
    assert.equal(stale.audit.filter((e) => e.event === 'delivery_invalidated').length, 1);
    assert.equal(f.remote.requests.length, 2);
  });
}

test('模型复核正在等待回包时接受新版，旧请求与迟到的通过结论均不能认可新版', async (t) => {
  let pending;
  const f = await environment(t, (res) => {
    pending = res;
  });
  await eventually(() => pending, '真实复核 POST 已到本地模型');
  const revise = await f.act('revise', { spec: { ...f.spec, instruction: '复核新版契约' } });
  assert.ok(revise.ok, JSON.stringify(revise));
  assert.equal(revise.data.specRev, 2);
  if (!pending.destroyed) reply(pending, accepted);
  assert.equal((await f.act('accept')).error.code, 'STALE_POLICY');
  assert.equal((await f.act('ack', { role: 'reviewer' })).error.code, 'STALE_POLICY');
  await eventually(() => {
    const r = f.stored();
    return r.attempts.find((a) => a.stepId === 'review')?.status === 'dispatch_uncertain';
  }, '作废中的旧复核保留待核对派单');
  assert.equal((await f.act('accept', { specRev: 2 })).ok, false);
  const snapshot = await f.detail();
  assert.deepEqual(snapshot.deliveries, []);
  assert.equal(snapshot.attempts.at(-1).boundSpecRev, 1);
  assert.deepEqual(snapshot.ackSpecRev, { executor: 1, reviewer: 1 });
  assert.equal(f.remote.requests.length, 2);
});

test('已认可的旧版结论留在原协议，双方接收新版也不能复用旧认可', async (t) => {
  const f = await environment(t);
  const previous = await f.accept();
  const revised = await f.act('revise', { spec: { ...f.spec, instruction: '依据更新后的标准重新验收' } });
  assert.ok(revised.ok);
  assert.equal((await f.act('accept')).error.code, 'STALE_POLICY');
  for (const role of ['executor', 'reviewer']) assert.ok((await f.act('ack', { specRev: 2, role })).ok);
  assert.equal((await f.act('accept', { specRev: 2 })).ok, false);
  assert.equal(f.stored().specRev, 2);
  assert.deepEqual(f.stored().deliveries, [previous]);
  assert.ok(f.stored().attempts.every((a) => a.boundSpecRev === 1));
  assert.equal(f.remote.requests.length, 2);
});

test('目标已暂存时即使提案前像准确也保留用户磁盘与暂存版本', async (t) => {
  const target = 'src/result.txt';
  const staged = '用户已暂存的版本\n';
  const disk = '用户又手改的磁盘版本\n';
  let head, index;
  const f = await environment(t, undefined, {
    expectedSha256: hash(disk),
    async prepare({ git, put }) {
      await put(target, '初始提交\n');
      git('add', '--', target);
      git('commit', '-m', 'Track the target before editing');
      head = git('rev-parse', 'HEAD');
      await put(target, staged);
      git('add', '--', target);
      index = git('rev-parse', ':' + target);
      assert.notEqual(index, git('rev-parse', 'HEAD:' + target));
      await put(target, disk);
      assert.equal(git('status', '--porcelain', '--', target), 'MM ' + target);
    },
  });
  const stopped = await f.state('paused');
  assert.equal(stopped.reason, 'FILE_ALREADY_STAGED');
  assert.deepEqual(
    f.remote.requests.map((r) => r.model),
    ['writer'],
  );
  assert.equal(await f.read(target), disk);
  assert.equal(f.git('rev-parse', 'HEAD'), head);
  assert.equal(f.git('rev-parse', ':' + target), index);
  assert.equal(f.git('show', ':' + target), staged.trimEnd());
  assert.deepEqual(f.stored().deliveries, []);
});

test('本次文件提交后紧跟外部提交，工作区快照拒绝将新的 HEAD 签作本次交付', async (t) => {
  let ours, external;
  const f = await environment(t, undefined, {
    beforeStart({ id, git }) {
      const change = NativeLedger.prototype.change;
      t.mock.method(NativeLedger.prototype, 'change', function (key, callback) {
        let fileCommitted = false;
        const result = change.call(this, key, (row, log) =>
          callback(row, (event, ...args) => {
            log(event, ...args);
            if (key === id && event === 'file_committed') fileCommitted = true;
          }),
        );
        // 此时 SQLite 事务已提交，Core 还在同步 change() 调用中，下一次快照尚未开始。
        if (fileCommitted && !external) {
          ours = git('rev-parse', 'HEAD');
          git('commit', '--allow-empty', '-m', 'External commit before snapshot');
          external = git('rev-parse', 'HEAD');
        }
        return result;
      });
    },
  });
  const result = await eventually(async () => {
    const task = await f.detail();
    return !['ready', 'running'].includes(task.status) && task;
  }, '并发提交后的终态');
  assert.match(ours ?? '', /^[a-f0-9]{40,64}$/, '已命中 file_committed 提交点');
  assert.notEqual(external, ours);
  assert.equal(f.git('rev-parse', 'HEAD^'), ours);
  assert.equal(f.git('rev-parse', 'HEAD'), external);
  assert.ok(['stale', 'paused'].includes(result.status), result.status + ' ' + result.reason);
  assert.equal((await f.act('accept')).ok, false);
  assert.deepEqual(f.stored().deliveries, []);
  assert.deepEqual(
    f.remote.requests.map((r) => r.model),
    ['writer'],
  );
  const recorded = result.audit.filter((e) => e.event === 'file_committed');
  assert.equal(recorded.length,1);
  assert.equal(recorded[0].details.sha,ours);
});
