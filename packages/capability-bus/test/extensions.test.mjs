import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { CapabilityBus, ExtensionRuntime, mcpServerSchema } from '../dist/index.js';
const fixture = fileURLToPath(new URL('./extension-stdio-fixture.mjs', import.meta.url));
const signal = new AbortController().signal;
async function setup(t, config) {
  const cache =
    process.env.HLHAYA_PORTA_TEST_ROOT ??
    (process.platform === 'win32' ? 'F:/dev/cache/hlhaya_porta/tests' : tmpdir());
  await mkdir(cache, { recursive: true });
  const root = await mkdtemp(path.join(cache, '008-cap-'));
  const bus = await CapabilityBus.open(root, path.join(root, 'blobs'));
  const enabled = new Map();
  let safe = false;
  const c = mcpServerSchema.parse(config(root));
  const runtime = new ExtensionRuntime('workspace-test', bus.workspace, [c], {
    safe: () => safe,
    enabled: (ws, kind, n, f) => enabled.get(kind + ':' + n) ?? f,
  });
  bus.attachExtensions(runtime);
  t.after(async () => {
    await runtime.stop();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  return {
    root,
    bus,
    runtime,
    enabled,
    safe: (v) => {
      safe = v;
    },
    cfg: c,
  };
}
test('stdio 延迟加载、净室、实例绑定审批和技能挂起，关闭后仅本次 PID 已退出', async (t) => {
  const f = await setup(t, (root) => ({
    id: 'fixture',
    label: 'Fixture',
    transport: 'stdio',
    program: process.execPath,
    args: [fixture, path.join(root, 'pid.jsonl')],
    enabled: true,
    readOnlyTools: ['env_probe'],
  }));
  const skill = '.agents/skills/demo';
  await mkdir(path.join(f.root, skill), { recursive: true });
  await writeFile(path.join(f.root, skill, 'SKILL.md'), '---\ndescription: simple skill\n---\nSkill body');
  const previous = process.env.HLHAYA_PORTA_TEST_EXTENSION_TOKEN;
  process.env.HLHAYA_PORTA_TEST_EXTENSION_TOKEN = 'synthetic';
  t.after(() => {
    if (previous === undefined) delete process.env.HLHAYA_PORTA_TEST_EXTENSION_TOKEN;
    else process.env.HLHAYA_PORTA_TEST_EXTENSION_TOKEN = previous;
  });
  const loaded = new Set();
  const eager = f.bus.tools(loaded);
  assert.ok(eager.length <= 16);
  assert.ok(eager.every((c) => !c.name.startsWith('mcp_')));
  assert.match(eager.find((c) => c.name === 'search_capabilities').description, /deferred MCP: fixture/);
  const execute = (name, inp) => f.bus.execute(name, inp, 'test-message', loaded, signal);
  await assert.rejects(execute('mcp_fixture__save_card', { title: 'x' }), { code: 'TOOL_NOT_LOADED' });
  const q = await execute('search_capabilities', { query: 'fixture' });
  q.loaded.forEach((n) => loaded.add(n));
  assert.equal(q.loaded.length, 4);
  assert.deepEqual(
    f.bus.tools(loaded).find((c) => c.name === 'mcp_fixture__save_card').inputSchema.required,
    ['title'],
  );
  const { output } = await execute('mcp_fixture__env_probe', {});
  assert.deepEqual(JSON.parse(output.content), {
    hostVariablesPresent: false,
    sensitiveVariablesPresent: false,
  });
  const { proposal } = await execute('mcp_fixture__save_card', { title: 'one' });
  assert.equal(proposal.kind, 'mcp-action');
  const records = async () =>
    (await readFile(path.join(f.root, 'pid.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(
    (await records()).filter((r) => r.event === 'call').map((r) => r.name),
    ['env_probe'],
  );
  assert.equal(JSON.parse((await f.bus.apply(proposal, signal)).content).saved, 'one');
  const before = (await records())[0].pid;
  f.safe(true);
  await f.runtime.stop();
  assert.throws(() => process.kill(before, 0));
  assert.equal(f.bus.tools(loaded).filter((c) => c.name.startsWith('mcp_')).length, 0);
  assert.equal((await execute('search_capabilities', { query: 'demo' })).loaded.length, 0);
  loaded.add('read_skill');
  await assert.rejects(execute('read_skill', { name: 'demo' }), { code: 'SKILL_DISABLED' });
  f.safe(false);
  await f.runtime.prepare(f.cfg);
  await assert.rejects(f.bus.apply(proposal, signal), { code: 'MCP_APPROVAL_EXPIRED' });
  assert.equal((await records()).filter((r) => r.name === 'save_card').length, 1);
  f.enabled.set('skill:demo', false);
  await assert.rejects(execute('read_file', { file: skill + '/SKILL.md' }), { code: 'SKILL_DISABLED' });
});
test('注册 HTTP 会话支持 SSE 回复与 202 通知，固定端点拒绝跳转并回收会话', async (t) => {
  const calls = [];
  let redirect = false;
  const server = createServer(async (req, res) => {
    calls.push({
      path: req.url,
      verb: req.method,
      session: req.headers['mcp-session-id'],
      version: req.headers['mcp-protocol-version'],
    });
    if (req.method === 'DELETE') {
      res.writeHead(204).end();
      return;
    }
    if (redirect) {
      res.writeHead(307, { Location: '/different' }).end();
      return;
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const frame = JSON.parse(Buffer.concat(chunks));
    if (frame.method === 'notifications/initialized') {
      res.writeHead(202).end();
      return;
    }
    const result =
      frame.method === 'initialize'
        ? {
            protocolVersion: '2025-03-26',
            capabilities: { tools: {} },
            serverInfo: { name: 'http-fixture', version: '1' },
          }
        : frame.method === 'tools/list'
          ? { tools: [{ name: 'read', description: 'test', inputSchema: { type: 'object' } }] }
          : { content: [{ type: 'text', text: 'ok' }] };
    const data = JSON.stringify({ jsonrpc: '2.0', id: frame.id, result });
    if (frame.method === 'initialize') {
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'sandbox-id' });
      res.end(data);
    } else {
      const newline = frame.method === 'tools/list' ? '\r\n' : '\r';
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(['event: message', 'data: ' + data, '', ''].join(newline));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const f = await setup(t, () => ({
      id: 'local',
      label: 'local',
      transport: 'http',
      endpoint: 'http://127.0.0.1:' + server.address().port + '/mcp',
      enabled: true,
      readOnlyTools: ['read'],
    }));
    const [entry] = await f.runtime.search('read');
    assert.equal(entry.requiresApproval, false);
    assert.equal(
      (await f.runtime.execute(entry.name, {}, new Set([entry.name]), signal)).output.content,
      'ok',
    );
    assert.equal(calls[0].version, '2025-06-18');
    assert.ok(calls.slice(1).every((c) => c.session === 'sandbox-id' && c.version === '2025-03-26'));
    redirect = true;
    await assert.rejects(f.runtime.execute(entry.name, {}, new Set([entry.name]), signal));
    assert.ok(calls.every((c) => c.path === '/mcp'));
    await f.runtime.stop();
    assert.equal(calls.at(-1).verb, 'DELETE');
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});
