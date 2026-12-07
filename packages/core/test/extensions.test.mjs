import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { CapabilityBus } from '@hlhaya-porta/capability-bus';
import { ExtensionSettings } from '../dist/extension-settings.js';
import { ExtensionService } from '../dist/extension-service.js';
import { fixture, folder, remove, post, frame, end, until, waitRun } from './util.mjs';
const program = fileURLToPath(
  new URL('../../capability-bus/test/extension-stdio-fixture.mjs', import.meta.url),
);
function call(res, n, name, args) {
  res.write(
    frame({
      tool_calls: [{ id: 'tool-' + n, index: 0, function: { name, arguments: JSON.stringify(args) } }],
    }),
  );
  res.end(
    'data: ' +
      JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) +
      '\n\ndata: [DONE]\n\n',
  );
}
test('真实模型循环只在检索后带 MCP schema，获准调用一次，安全模式使待批实例失效', async (t) => {
  const root = await folder(),
    other = await folder();
  const log = path.join(root, 'fixture-pids.jsonl');
  const counts = async () => (await fs.readFile(log, 'utf8')).trim().split('\n').map(JSON.parse);
  const f = await fixture(
    t,
    (res, body, n) => {
      res.writeHead(200);
      if (n === 1 || n === 4) return call(res, n, 'search_capabilities', { query: 'save_card' });
      if (n === 2 || n === 5) return call(res, n, 'mcp_fixture__save_card', { title: 'card-' + n });
      res.write(frame({ content: 'done' }));
      end(res);
    },
    {
      trustedRoots: [root, other],
      mcpServers: [
        {
          id: 'fixture',
          label: 'Fixture',
          transport: 'stdio',
          program: process.execPath,
          args: [program, log],
          enabled: false,
        },
      ],
    },
  );
  t.after(async () => {
    await remove(root);
    await remove(other);
  });
  const session = (await f.api('/api/sessions', post({ workspacePath: root }))).data.id;
  const otherSession = (await f.api('/api/sessions', post({ workspacePath: other }))).data.id;
  const base = '/api/sessions/' + session,
    ext = base + '/extensions';
  const otherState = (await f.api('/api/sessions/' + otherSession + '/extensions')).data;
  assert.equal(otherState.servers[0].enabled, false);
  const enabled = (await f.api(ext + '/servers/fixture', post({ enabled: true }))).data;
  assert.equal(enabled.servers[0].status, 'running');
  assert.notEqual(enabled.workspaceId, otherState.workspaceId);
  assert.equal(
    (await f.api(ext + '/servers/fixture', post({ enabled: true, program: 'wrong' }))).status,
    400,
  );
  assert.equal((await f.api('/api/sessions/' + otherSession + '/extensions')).data.servers[0].enabled, false);
  const go = async () =>
    (await f.api(base + '/turns', post({ clientTurnId: randomUUID(), text: 'make one save' }))).data.run
      .runId;
  const approval = () =>
    until(async () => (await f.api(base)).data.pendingApprovals.find((a) => a.status === 'pending'));
  const decide = (id) => f.api('/api/approvals/' + id + '/decision', post({ approve: true }));
  const first = await go(),
    a = await approval();
  assert.equal(a.kind, 'mcp-action');
  assert.deepEqual(a.payload, {
    serverId: 'fixture',
    toolName: 'mcp_fixture__save_card',
    arguments: { title: 'card-2' },
    workspaceId: enabled.workspaceId,
  });
  assert.equal((await counts()).filter((r) => r.event === 'call').length, 0);
  assert.ok(
    f.up.requests[0].tools.length <= 16 &&
      f.up.requests[0].tools.every((t) => !t.function.name.startsWith('mcp_')),
  );
  assert.deepEqual(
    f.up.requests[1].tools.find((t) => t.function.name === 'mcp_fixture__save_card').function.parameters
      .required,
    ['title'],
  );
  await Promise.all([decide(a.id), decide(a.id)]);
  await waitRun(f.api, first, 'completed');
  assert.equal((await f.api('/api/approvals/' + a.id)).data.status, 'applied');
  const second = await go(),
    stale = await approval();
  const pid = (await counts())[0].pid;
  assert.equal((await f.api(ext + '/safe-mode', post({ enabled: true }))).data.safeMode, true);
  assert.throws(() => process.kill(pid, 0));
  assert.equal((await f.api('/api/sessions/' + otherSession + '/extensions')).data.safeMode, true);
  assert.equal((await f.api(ext + '/safe-mode', post({ enabled: false }))).data.servers[0].status, 'running');
  await decide(stale.id);
  await waitRun(f.api, second, 'completed');
  assert.equal((await f.api('/api/approvals/' + stale.id)).data.status, 'failed');
  assert.equal((await counts()).filter((r) => r.name === 'save_card').length, 1);
  await f.daemon.close();
  for (const p of (await counts()).filter((r) => r.event === 'started'))
    assert.throws(() => process.kill(p.pid, 0));
});
test('安全模式跨新 SQLite 连接保留，状态页跳过工作区技能扫描', async (t) => {
  const root = await folder();
  const store = path.join(root, 'preferences.db');
  let db = new DatabaseSync(store);
  new ExtensionSettings(db).set('', 'mode', 'safe', true);
  db.close();
  db = new DatabaseSync(store);
  const bus = await CapabilityBus.open(root, path.join(root, 'blobs'));
  Object.defineProperty(bus, 'skills', {
    value: () => {
      throw new Error('safe mode attempted to scan');
    },
  });
  const service = new ExtensionService(new ExtensionSettings(db), () => bus);
  t.after(async () => {
    try {
      await service.close();
    } finally {
      db.close();
      await remove(root);
    }
  });
  const state = await service.route(
    { method: 'GET' },
    new URL('http://127.0.0.1/api/sessions/' + randomUUID() + '/extensions'),
    () => assert.fail(),
  );
  assert.equal(state.safeMode, true);
  assert.deepEqual(state.skills, []);
});
