import { verifyExited } from './process-check.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn, execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';
test(
  'Windows Electron sandbox, DPAPI persistence and restricted Core child IPC',
  { skip: process.platform !== 'win32', timeout: 240000 },
  async (t) => {
    const base = resolveTestRoot("tests");
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, 'desktop-'));
    await fs.mkdir(path.join(dir, 'electron-user'));
    const secret = randomBytes(24).toString('hex');
    let requests = 0,
      matched = 0;
    const server = createServer((req, res) => {
      requests++;
      if (req.headers.authorization === 'Bearer ' + secret) matched++;
      req.resume();
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
    });
    await fs.writeFile(
      path.join(dir, 'config.json'),
      JSON.stringify({
        channels: [
          {
            id: 'a',
            name: 'mock',
            protocol: 'openai-chat',
            baseUrl: 'http://127.0.0.1:' + server.address().port,
            credentialRef: 'test-ref',
            enabled: true,
            priority: 1,
          },
        ],
        policy: {
          mode: 'failover',
          primaryChannelId: 'a',
          failoverQueue: ['a'],
          retryOnStatusCodes: [503],
          maxAttempts: 1,
          circuitBreaker: { cooldownMs: 100, failureThreshold: 2, halfOpenMaxCalls: 1 },
        },
      }),
    );
    const prep = fileURLToPath(new URL('../../../scripts/prepare-electron.ps1', import.meta.url));
    const ps = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const exe = execFileSync(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', prep], {
      encoding: 'utf8',
      windowsHide: true,
    }).trim();
    const entry = await fs.realpath(fileURLToPath(new URL('../dist/main.js', import.meta.url)));
    for (const save of [true, false]) {
      const env = { ...process.env, PORTA_FIXTURE_DIR: dir, PORTA_SHELL_ENTRY: entry };
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.NODE_OPTIONS;
      delete env.PORTA_FIXTURE_SECRET;
      if (save) env.PORTA_FIXTURE_SECRET = secret;
      const child = spawn(exe, [fileURLToPath(new URL('./electron-runner.mjs', import.meta.url))], {
        env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '',
        err = '';
      child.stdout.on('data', (v) => (out += v));
      child.stderr.on('data', (v) => (err += v));
      const stop = setTimeout(() => child.kill(), 100000);
      try {
        const [code] = await once(child, 'exit');
        assert.equal(code, 0, (out + err).replaceAll(secret, '[redacted]').slice(-1500));
      } finally {
        clearTimeout(stop);
      }
      assert.ok(
        !err.includes('DESKTOP_TEST_ERROR') && out.includes('PROCESS_IDS'),
        (out + err).replaceAll(secret, '[redacted]').slice(-2500),
      );
      t.diagnostic('本次已退出的 PID ' + (await verifyExited(out)).join(', '));
      assert.match(out, /"electron":"45\.6\.0"/);
    }
    assert.equal(requests, 2);
    assert.equal(matched, 2);
    const db = new DatabaseSync(path.join(dir, 'hlhaya_porta', 'credentials.sqlite'), { readOnly: true });
    try {
      const row = db.prepare('SELECT encrypted FROM vault WHERE ref=?').get('test-ref');
      assert.ok(row.encrypted instanceof Uint8Array);
      assert.ok(!Buffer.from(row.encrypted).includes(Buffer.from(secret)));
    } finally {
      db.close();
    }
    assert.ok(
      !(await fs.readFile(path.join(dir, 'hlhaya_porta', 'credentials.sqlite'))).includes(
        Buffer.from(secret),
      ),
    );
    t.diagnostic(
      'Electron 45.6.0 · 两次独立启动 · DPAPI 解密后的模拟上游鉴权命中 2/2 · renderer 无读取凭据接口',
    );
  },
);
