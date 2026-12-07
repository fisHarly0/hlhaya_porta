import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import {
  fixture,
  folder,
  remove,
  post,
  end,
  frame,
  waitRun,
  upstream,
  channel,
  policy,
  client,
} from './util.mjs';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { startDaemon } from '@hlhaya-porta/core';
async function setup(t) {
  const root = await folder(),
    inside = path.join(root, 'internal'),
    customer = path.join(root, 'client');
  for (const dir of [inside, customer]) {
    await mkdir(dir);
    const git = (...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'pipe' });
    git('init', '-b', 'main');
    await writeFile(path.join(dir, 'a.md'), 'fixture');
    git('add', 'a.md');
    git('-c', 'user.name=Porta', '-c', 'user.email=porta@localhost', 'commit', '-m', 'initial');
  }
  const f = await fixture(
    t,
    (res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(frame({ content: 'hi' }));
      end(res);
    },
    {
      trustedRoots: [inside, customer],
      workspacePolicies: [{ root: customer, clientProjectIsolated: true }],
    },
  );
  t.after(() => remove(root));
  const session = async (root, title) =>
    (await f.api('/api/sessions', post({ workspacePath: root, title }))).data.id;
  const personal = await session(inside, 'internal-title'),
    client = await session(customer, 'customer-title');
  const act = (sessionId, command) => f.api('/api/insights/memory', post({ sessionId, command }));
  const search = async (sessionId, q = '', global = true) =>
    (
      await f.api(
        '/api/insights/memory?' +
          new URLSearchParams({ sessionId, query: q, includeGlobalUser: String(global) }),
      )
    ).data;
  return { ...f, personal, client, customer, inside, act, search };
}
test('客户隔离同时作用于系统提示、搜索、按 ID 修改及 USER.md 导入导出', async (t) => {
  const f = await setup(t),
    mark = ['private_global_one', 'private_global_two', 'private_repo_three'];
  for (const [i, s] of mark.entries())
    assert.equal(
      (
        await f.act(f.personal, {
          action: 'create',
          scope: i < 2 ? 'global-user' : 'repo',
          content: s,
          category: 'constraint',
        })
      ).ok,
      true,
    );
  await f.act(f.client, {
    action: 'create',
    scope: 'session',
    category: 'preference',
    content: '客户分镜标题',
  });
  const accessible = await f.search(f.personal, 'private');
  assert.equal(accessible.items.length, 3);
  for (const q of ['', 'private', 'private_global_one', '" OR 1', 'internal-title']) {
    const deny = await f.search(f.client, q);
    assert.equal(deny.clientProjectIsolated, true);
    assert.equal(
      deny.items.some((x) => x.scope === 'global-user' || mark.includes(x.content)),
      false,
    );
    assert.equal(
      deny.sessions.some((j) => j.id === f.personal),
      false,
    );
  }
  assert.equal((await f.search(f.client, '分镜')).items.length, 1);
  for (const action of ['import', 'export'])
    assert.equal((await f.act(f.client, { action, scope: 'global-user' })).status, 403);
  assert.equal((await f.act(f.client, { action: 'delete', id: accessible.items[0].id })).status, 404);
  for (const id of [f.personal, f.client]) {
    const r = (
      await f.api('/api/sessions/' + id + '/turns', post({ clientTurnId: randomUUID(), text: 'say hi' }))
    ).data.run;
    await waitRun(f.api, r.runId, 'completed');
  }
  const actual = f.up.requests.map((x) => JSON.stringify(x));
  for (const s of mark) {
    assert.ok(actual[0].includes(s));
    assert.ok(!actual[1].includes(s));
  }
  assert.ok(actual[1].includes('客户分镜标题'));
  const history = await f.search(f.client, 'say hi');
  assert.deepEqual(
    history.sessions.map((s) => s.id),
    [f.client],
  );
  assert.ok(history.sessions[0].summary.includes('say hi'));
  const telemetry = (await f.api('/api/insights/usage?role=planner')).data;
  assert.equal(telemetry.unknownUsage, 2);
  assert.equal(telemetry.totalAttempts, 2);
  assert.equal(telemetry.groups[0].inputTokens, null);
  assert.equal(telemetry.groups[0].cacheRatio, null);
  assert.equal((await f.api('/api/insights/usage?role=reviewer')).data.totalAttempts, 0);
});
test('记忆保留 repo 提交与替代链，显式导出验证文件前像与重复导入', async (t) => {
  const f = await setup(t);
  const create = (
    await f.act(f.personal, { action: 'create', scope: 'repo', category: 'decision', content: 'version one' })
  ).data;
  const old = create.items[0];
  assert.match(old.commitSha, /^[a-f0-9]{40,64}$/);
  assert.equal(old.branch, 'main');
  const edit = (await f.act(f.personal, { action: 'revise', id: old.id, content: 'version two' })).data;
  const current = edit.items.find((x) => x.content === 'version two');
  assert.equal(edit.items.find((x) => x.id === old.id).supersededById, current.id);
  assert.equal((await f.act(f.personal, { action: 'status', id: old.id, status: 'active' })).status, 409);
  let r = await f.act(f.personal, { action: 'export', scope: 'repo', expectedSha256: null });
  assert.ok(r.ok, JSON.stringify(r));
  const hash = r.data.fileSha256.repo,
    doc = path.join(f.inside, 'MEMORY.md');
  assert.match(await readFile(doc, 'utf8'), /version two/);
  r = await f.act(f.personal, { action: 'import', scope: 'repo', expectedSha256: hash });
  assert.equal(r.data.items.length, 2);
  await writeFile(doc, 'external edit');
  assert.equal(
    (await f.act(f.personal, { action: 'export', scope: 'repo', expectedSha256: hash })).status,
    409,
  );
  assert.equal(await readFile(doc, 'utf8'), 'external edit');
  const latest = (
    await f.act(f.personal, { action: 'revise', id: current.id, content: 'version three' })
  ).data.items.find((i) => i.content === 'version three');
  const remaining = (await f.act(f.personal, { action: 'delete', id: current.id })).data.items;
  assert.equal(remaining.find((i) => i.id === old.id).supersededById, latest.id);
  assert.equal(
    remaining.some((i) => i.id === current.id),
    false,
  );
  assert.equal(
    (await f.api('/api/insights/routing', post({ mode: 'aggregation' }))).data.mode,
    'aggregation',
  );
  assert.equal((await f.api('/api/insights/balance', post({ channelId: 'a' }))).status, 400);
});
test('同步目标不可读取时照常创建和检索，命令重放一次，覆盖失败保留磁盘', async (t) => {
  const f = await setup(t),
    doc = path.join(f.inside, 'MEMORY.md');
  const buffer = Buffer.alloc(1024 * 1024 + 1, 65);
  await writeFile(doc, buffer);
  const command = {
    action: 'create',
    operationId: randomUUID(),
    scope: 'session',
    content: 'unique entry',
    category: 'constraint',
  };
  const reply = await f.act(f.personal, command);
  assert.ok(reply.ok, JSON.stringify(reply));
  assert.ok(reply.data.fileErrors.repo);
  assert.equal(reply.data.fileSha256.repo, undefined);
  assert.equal((await f.act(f.personal, command)).data.items.length, 1);
  assert.equal((await f.act(f.personal, { ...command, content: 'changed' })).status, 409);
  assert.equal(
    (await f.act(f.personal, { action: 'export', scope: 'repo', expectedSha256: null })).ok,
    false,
  );
  assert.deepEqual(await readFile(doc), buffer);
});
test('Anthropic 缓存分母包含创建，缺失创建用量不参与比值', async (t) => {
  const up = await upstream((res, body, n) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const packet = (x) => res.write('data: ' + JSON.stringify(x) + '\n\n');
    packet({
      type: 'message_start',
      message: {
        usage: {
          input_tokens: 10,
          cache_read_input_tokens: 90,
          ...(n === 1 ? { cache_creation_input_tokens: 100 } : {}),
        },
      },
    });
    packet({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } });
    packet({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } });
    packet({ type: 'message_stop' });
    res.end();
  });
  const d = await folder(),
    token = randomUUID(),
    s = await startDaemon({
      databaseFile: path.join(d, 'stats.sqlite'),
      bootToken: token,
      gateway: new RelayGateway(
        [{ ...channel('a', up.url), protocol: 'anthropic-messages' }],
        policy,
        async () => 'fixture',
      ),
    });
  t.after(async () => {
    await s.close();
    await up.close();
    await remove(d);
  });
  const api = client(s.url, token),
    session = (await api('/api/sessions', post({}))).data.id;
  for (let i = 0; i < 2; i++) {
    const run = (
      await api('/api/sessions/' + session + '/turns', post({ clientTurnId: randomUUID(), text: 'read' }))
    ).data.run;
    await waitRun(api, run.runId, 'completed');
  }
  const result = (await api('/api/insights/usage')).data;
  assert.equal(result.groups.length, 1);
  const g = result.groups[0];
  assert.equal(g.attempts, 2);
  assert.equal(g.unknownUsage, 0);
  assert.equal(g.cacheSamples, 1);
  assert.equal(g.cacheRatio, 0.45);
  assert.equal(
    result.attempts.find((x) => x.usage.cacheCreationInputTokens !== undefined).usage
      .cacheCreationInputTokens,
    100,
  );
});
