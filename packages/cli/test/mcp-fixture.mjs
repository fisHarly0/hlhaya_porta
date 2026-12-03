import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createPrivateTestDirectory } from '../../../scripts/test-private-directory.mjs';
import { fixture, post, remove } from '../../core/test/util.mjs';

export const cli = fileURLToPath(new URL('../dist/main.js', import.meta.url));
export async function setup(t) {
  const base =
    process.env.HLHAYA_PORTA_TEST_ROOT ??
    (process.platform === 'win32' ? 'F:/dev/cache/hlhaya_porta/tests' : '/tmp/porta-tests');
  await mkdir(base, { recursive: true });
  const root = createPrivateTestDirectory(base, 'mcp-stdio-');
  const personal = path.join(root, 'personal'),
    customer = path.join(root, 'customer'),
    home = path.join(root, 'cli-home');
  const handshake = path.join(root, 'runtime.json');
  const cleanups = [];
  t.after(async () => {
    try {
      for (const fn of cleanups.reverse()) await fn();
    } finally {
      await remove(root);
    }
  });
  await mkdir(home);
  for (const dir of [personal, customer]) {
    await mkdir(dir);
    const git = (...args) => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe', windowsHide: true });
    git('init', '-b', 'main');
    for (let i = 1; i <= 2; i++) {
      await writeFile(path.join(dir, 'note.txt'), String(i));
      git('add', 'note.txt');
      git('-c', 'user.name=Porta', '-c', 'user.email=porta@localhost', 'commit', '-m', 'save ' + i);
    }
  }
  const f = await fixture(
    { after: (fn) => cleanups.push(fn) },
    (res) => {
      res.writeHead(500);
      res.end();
    },
    {
      trustedRoots: [personal, customer],
      workspacePolicies: [{ root: customer, clientProjectIsolated: true }],
      runtimeHandshakeFile: handshake,
      switchboard: { home, resolve: async () => undefined },
    },
  );
  const call = async (route, body) => {
    const r = await f.api(route, body === undefined ? undefined : post(body));
    assert.equal(r.ok, true, r.error?.code);
    return r.data;
  };
  const create = (workspacePath, title) => call('/api/sessions', { workspacePath, title });
  const one = (await create(personal, 'Personal reference password="sample title phrase"')).id;
  const two = (await create(customer, 'Customer-only reference')).id;
  const env = { ...process.env, HOME: home, USERPROFILE: home, HLHAYA_PORTA_HANDSHAKE: handshake };
  async function connect(workspace, overrides = {}) {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cli, 'mcp-serve', ...(workspace ? ['--workspace', workspace] : [])],
      env: { ...env, ...overrides },
      stderr: 'pipe',
    });
    const client = new Client({ name: 'porta-verification', version: '1.0.0' });
    const errors = [];
    let stderr = '';
    client.onerror = (e) => errors.push(e.message);
    transport.stderr.on('data', (b) => {
      stderr += b;
    });
    let pid;
    try {
      await client.connect(transport, { timeout: 20000 });
      pid = transport.pid;
    } catch (e) {
      await client.close();
      throw Error(stderr.trim() || e.message);
    }
    const close = async () => {
      await client.close();
      for (let i = 0; i < 100; i++) {
        try {
          process.kill(pid, 0);
        } catch (e) {
          if (e.code === 'ESRCH') return;
          throw e;
        }
        await delay(30);
      }
      throw Error('MCP child did not exit: ' + pid);
    };
    cleanups.push(close);
    async function invoke(name, args = {}) {
      const result = await client.callTool({ name: 'porta_' + name, arguments: args }, undefined, {
        timeout: 30000,
      });
      if (result.isError) return { error: result.content[0]?.text };
      assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
      return result.structuredContent;
    }
    return { client, transport, pid, close, invoke, errors, stderr: () => stderr };
  }
  return {
    ...f,
    call,
    root,
    home,
    personal,
    customer,
    one,
    two,
    handshake,
    env,
    connect,
    onClose: (fn) => cleanups.push(fn),
  };
}
export const operation = () => ({ operationId: randomUUID(), category: 'constraint' });
