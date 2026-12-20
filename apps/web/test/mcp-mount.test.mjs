import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer as httpServer } from 'node:http';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createServer } from 'vite';
import { mcpConfigSnippet, mcpClients } from '@hlhaya-porta/contracts';
import { collect, makeElement, propsOf, setupDom } from './ui-fixture.mjs';

const dir = 'C:\\Users\\example\\使用 空格\\项目';
const launch = {
  command: 'C:\\Program Files\\Porta\\Porta.exe',
  args: ['C:\\Program Files\\Porta\\cli\\main.js', 'mcp-serve'],
  env: { ELECTRON_RUN_AS_NODE: '1' },
};
const roots = [{ workspaceId: 'bound', rootPath: dir, label: '项目', branch: 'main' }];

test('五种 MCP 配置保留独立参数、目录范围和宿主环境白名单', () => {
  for (const path of [undefined, dir]) {
    for (const client of mcpClients) {
      const text = mcpConfigSnippet(client, launch, path);
      const args = path ? [...launch.args, '--workspace', path] : launch.args;
      if (client === 'codex') {
        assert.deepEqual(text.split('\n'), [
          '[mcp_servers.porta]',
          'command = ' + JSON.stringify(launch.command),
          'args = ' + JSON.stringify(args),
          '',
          '[mcp_servers.porta.env]',
          'ELECTRON_RUN_AS_NODE = "1"',
        ]);
      } else if (client === 'opencode') {
        assert.deepEqual(JSON.parse(text).mcp.servers.porta, {
          type: 'local',
          command: [launch.command, ...args],
          environment: launch.env,
        });
      } else {
        assert.deepEqual(JSON.parse(text).mcpServers.porta, {
          command: launch.command,
          args,
          env: launch.env,
        });
      }
      assert.throws(
        () => mcpConfigSnippet(client, { ...launch, env: { ...launch.env, BOOT_TOKEN: 'fake-fixture' } }),
        /环境变量/,
      );
    }
  }
  assert.throws(() => mcpConfigSnippet('opencode', launch, '/project/{env:HOME}'), /变量/);
  assert.throws(() => mcpConfigSnippet('cursor', launch, '/project/${workspaceFolder}'), /变量/);
  assert.deepEqual(launch.args, ['C:\\Program Files\\Porta\\cli\\main.js', 'mcp-serve']);
});

async function page(t, cfg, workspaceId) {
  const { doc } = setupDom();
  const root = createRoot(doc.body.appendChild(makeElement('div', doc)));
  const vite = await createServer({
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(async () => {
    await act(() => root.unmount());
    await vite.close();
  });
  const { McpMount } = await vite.ssrLoadModule('/src/zones/extensions/McpMount.tsx');
  const by = (fn) => collect(doc.body, fn)[0];
  const button = (name) => propsOf(by((n) => n.tagName === 'BUTTON' && n.textContent === name));
  const field = (label) => propsOf(by((n) => n.attributes?.['aria-label'] === label));
  return {
    doc,
    button,
    field,
    render: () => act(() => root.render(React.createElement(McpMount, { conn: cfg, workspaceId }))),
    click: (name) => act(async () => button(name).onClick()),
    input: (label, target) => act(async () => field(label).onChange({ target })),
    preview: () => by((n) => n.tagName === 'PRE')?.textContent,
  };
}

test('挂载弹窗桌面复制仅传客户端与已授权目录，宿主失败时保留片段', async (t) => {
  const cfg = { mode: 'desktop', baseUrl: '', bootToken: 'fixture-never-export' };
  const p = await page(t, cfg, 'bound'),
    copied = [];
  let reject = false;
  window.porta = {
    mcpLaunch: async () => launch,
    listWorkspaces: async () => roots,
    copyMcpConfig: async (...args) => {
      if (reject) throw Error('WORKSPACE_NOT_AUTHORIZED');
      copied.push(args);
    },
  };
  await p.render();
  assert.equal(p.preview(), undefined);
  await p.click('挂载 Porta');
  for (const client of mcpClients) {
    await p.input('MCP 客户端', { value: client });
    assert.equal(p.preview(), mcpConfigSnippet(client, launch));
    await p.click('复制配置');
    assert.deepEqual(copied.at(-1), [client, undefined]);
  }
  await p.input('绑定当前工作区', { checked: true });
  assert.equal(p.preview(), mcpConfigSnippet('opencode', launch, dir));
  await p.click('复制配置');
  assert.deepEqual(copied.at(-1), ['opencode', dir]);
  assert.match(p.doc.body.textContent, /已复制配置/);
  reject = true;
  await p.click('复制配置');
  assert.match(p.doc.body.textContent, /复制失败/);
  assert.doesNotMatch(p.doc.body.textContent, /已复制配置|fixture-never-export/);
  await p.click('关闭');
  assert.equal(p.preview(), undefined);
});

test('浏览器确认安装后复制 PATH 命令；已撤权的目录在复制时解除绑定', async (t) => {
  const cfg = { mode: 'live', baseUrl: 'http://127.0.0.1:9999', bootToken: 'fixture-never-export' };
  const p = await page(t, cfg, 'bound'),
    copied = [];
  let authorized = true;
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url, cfg.baseUrl + '/api/workspaces');
    return Response.json({ ok: true, data: authorized ? roots : [] });
  });
  const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (s) => copied.push(s) },
  });
  t.after(() => {
    if (previous) Object.defineProperty(navigator, 'clipboard', previous);
    else delete navigator.clipboard;
  });
  await p.render();
  await p.click('挂载 Porta');
  assert.equal(p.button('复制配置').disabled, true);
  await p.input('已安装 Porta CLI', { checked: true });
  await p.input('绑定当前工作区', { checked: true });
  assert.deepEqual(JSON.parse(p.preview()).mcpServers.porta, {
    command: 'porta',
    args: ['mcp-serve', '--workspace', dir],
  });
  await p.click('复制配置');
  assert.deepEqual(copied, [p.preview()]);
  authorized = false;
  await p.click('复制配置');
  assert.equal(copied.length, 1);
  assert.match(p.doc.body.textContent, /已不在授权列表/);
  assert.equal(p.field('绑定当前工作区').disabled, true);
  assert.deepEqual(JSON.parse(p.preview()).mcpServers.porta, { command: 'porta', args: ['mcp-serve'] });
});
