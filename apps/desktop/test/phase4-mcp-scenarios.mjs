import assert from 'node:assert/strict';
import { realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { clipboard } from 'electron';

const sdk = createRequire(new URL('../../../packages/cli/package.json', import.meta.url));
const { Client } = sdk('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = sdk('@modelcontextprotocol/sdk/client/stdio.js');
const clients = ['antigravity', 'claude-desktop', 'codex', 'cursor', 'opencode'];

function decode(id, snippet) {
  if (id === 'codex') {
    // 此配置只含两个固定 TOML 表、一个字符串数组及两个普通字符串。
    const lines = snippet.split('\n');
    assert.deepEqual([lines[0], lines[3], lines[4]], ['[mcp_servers.porta]', '', '[mcp_servers.porta.env]']);
    assert.equal(lines.length, 6);
    const value = (line, key) => {
      assert.ok(line.startsWith(key + ' = '));
      return JSON.parse(line.slice(key.length + 3));
    };
    return { command: value(lines[1], 'command'), args: value(lines[2], 'args'),
      env: { ELECTRON_RUN_AS_NODE: value(lines[5], 'ELECTRON_RUN_AS_NODE') } };
  }
  const config = JSON.parse(snippet);
  if (id === 'opencode') {
    const server = config.mcp.servers.porta;
    assert.equal(server.type, 'local');
    const [command, ...args] = server.command;
    return { command, args, env: server.environment };
  }
  return config.mcpServers.porta;
}

async function connect(config, bound, processes) {
  const transport = new StdioClientTransport({ ...config, stderr: 'pipe' });
  const client = new Client({ name: 'porta-window-test', version: '1' });
  try {
    await client.connect(transport, { timeout: 12000 });
    const pid = transport.pid;
    assert.ok(Number.isSafeInteger(pid));
    processes.add(pid);
    const names = (await client.listTools()).tools.map((tool) => tool.name).sort();
    if (bound) {
      assert.equal(names.length, 12);
      assert.ok(names.includes('porta_git_saves'));
      assert.ok(names.includes('porta_canvas_read'));
      assert.ok(names.includes('porta_canvas_apply'));
    } else assert.deepEqual(names, ['porta_apply_profile', 'porta_list_profiles', 'porta_overview']);
    const reply = await client.callTool({ name: 'porta_overview', arguments: {} });
    assert.equal(reply.isError, undefined);
    assert.equal(reply.structuredContent.daemon, 'ready');
    assert.equal(reply.structuredContent.sqlite, 'ready');
    return { pid, tools: names.length };
  } finally {
    if (transport.pid) processes.add(transport.pid);
    await client.close();
    await transport.close();
  }
}

export async function exerciseMcpConfig(page, dir, processes) {
  const root = path.join(dir, '协作 workspace'), q = JSON.stringify;
  const { js, input, click, wait, text } = page;
  const workspaceSelect = 'select[aria-label="新会话工作区"]';
  await wait('[...document.querySelectorAll(' + q(workspaceSelect + ' option') + ')].some(o=>o.value===' + q(root) + ')');
  await input(workspaceSelect, root);
  await click('新建');
  await wait('document.querySelector(".chat-header-title")?.innerText==="新会话 #1"');
  const sessionId = (await js('window.porta.sessions()')).find((session) => session.workspacePath === root).id;
  await click('扩展与记忆');
  await input('select[aria-label="扩展工作区会话"]', sessionId);
  await click('能力与 Skills');
  await click('挂载 Porta');
  const box = 'input[aria-label="绑定当前工作区"]';
  await wait('document.querySelector(' + q(box) + ')?.disabled===false');
  const launch = await js('window.porta.mcpLaunch()');
  assert.deepEqual(launch, {
    command: process.execPath,
    args: [await realpath(path.join(dir, 'Porta 应用 files/resources/app/node_modules/@hlhaya-porta/cli/dist/main.js')), 'mcp-serve'],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  });
  assert.match(launch.command, /Porta Desktop runtime[\\/]Porta\.exe$/);

  const writes = [], evidence = [];
  const original = clipboard.writeText;
  clipboard.writeText = (value) => { writes.push(value); };
  try {
    await assert.rejects(js('window.porta.mcpLaunch("arbitrary")'), /INVALID_REQUEST/);
    await assert.rejects(js('window.porta.copyMcpConfig("raw clipboard text")'), /INVALID_REQUEST/);
    await assert.rejects(js('window.porta.copyMcpConfig("cursor",' + q(dir) + ')'), /WORKSPACE_NOT_AUTHORIZED/);
    assert.equal(writes.length, 0);
    for (const [i, id] of clients.entries()) {
      const bound = i > 0;
      if (i === 1) await js('document.querySelector(' + q(box) + ').click()');
      await input('select[aria-label="MCP 客户端"]', id);
      const snippet = await wait('document.querySelector("pre[data-mcp-config]")?.textContent');
      const config = decode(id, snippet);
      assert.deepEqual(config, { ...launch, args: bound ? [...launch.args, '--workspace', root] : launch.args });
      await click('复制配置');
      await text('已复制配置');
      assert.equal(writes.length, i + 1);
      assert.equal(writes[i], snippet);
      evidence.push({ id, ...await connect(decode(id, writes[i]), bound, processes) });
    }
  } finally { clipboard.writeText = original; }
  console.log('MCP_CONFIG_EVIDENCE ' + JSON.stringify(evidence));
}
