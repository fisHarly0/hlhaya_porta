import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import * as fs from 'node:fs/promises';
import { phase3WindowFixture } from './phase3-window-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';

// Reuse immutable build inputs. Only the per-test runtime filename, companion CLI and desktop package
// must really reside under paths with spaces to exercise Windows program and argv handling.
async function spacedLayout(dir, binary, entry, links) {
  async function linkDirectory(target, alias) {
    await fs.symlink(target, alias, 'junction');
    links.push(alias);
  }
  const runtime = path.join(dir, 'Porta Desktop runtime');
  await fs.mkdir(runtime);
  for (const item of await fs.readdir(path.dirname(binary), { withFileTypes: true })) {
    const from = path.join(path.dirname(binary), item.name);
    const to = path.join(runtime, item.name === path.basename(binary) ? 'Porta.exe' : item.name);
    if (item.isDirectory()) await linkDirectory(from, to);
    else await fs.link(from, to);
  }
  const packages = path.resolve(path.dirname(entry), '../..');
  const modules = path.join(dir, 'Porta 应用 files', 'resources', 'app', 'node_modules');
  const scope = path.join(modules, '@hlhaya-porta');
  await fs.mkdir(scope, { recursive: true });
  for (const name of ['cli', 'desktop']) {
    const src = path.join(packages, name), dest = path.join(scope, name);
    await fs.cp(path.join(src, 'dist'), path.join(dest, 'dist'), { recursive: true });
    await fs.copyFile(path.join(src, 'package.json'), path.join(dest, 'package.json'));
  }
  for (const name of ['contracts', 'core', 'web'])
    await linkDirectory(path.join(packages, name), path.join(scope, name));
  await linkDirectory(path.join(packages, 'desktop', 'node_modules'), path.join(scope, 'desktop', 'node_modules'));
  return {
    binary: path.join(runtime, 'Porta.exe'),
    entry: path.join(scope, 'desktop', 'dist', 'main.js'),
  };
}

test('015 正式窗口五客户端逐一复制，从带空格的程序、CLI 和授权根启动真实 MCP 服务', {
  skip: process.platform !== 'win32', timeout: 240000,
}, async (t) => {
  const { dir, config } = await phase3WindowFixture(t, 'mcp');
  const root = path.join(dir, '协作 workspace');
  await fs.mkdir(root);
  await config({ trustedRoots: [root] });
  const links = [];
  let proof;
  try {
    proof = await runTestElectron(dir, 'phase4-015', 'MCP_CONFIG_WINDOW_PASS', (binary, entry) =>
      spacedLayout(dir, binary, entry, links));
  } finally {
    for (const alias of links) {
      assert.ok((await fs.lstat(alias)).isSymbolicLink() && alias.startsWith(dir + path.sep));
      await fs.unlink(alias);
    }
  }
  const evidence = JSON.parse(proof.output.match(/^MCP_CONFIG_EVIDENCE (.+)$/m)[1]);
  assert.equal(evidence.length, 5);
  assert.ok(evidence.every((row) => proof.pids.includes(row.pid)));
  t.diagnostic('五种页面片段分别启动官方 stdio，工具数和 CLI PID ' + JSON.stringify(evidence));
  t.diagnostic('本次已退出的桌面、Core 与 CLI PID ' + proof.pids.join(', '));
});
