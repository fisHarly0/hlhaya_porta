import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import * as fs from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { runTestElectron } from './run-test-electron.mjs';
import { isIsolatedFromRealProfile, resolveTestRoot } from '../../../scripts/portable-paths.mjs';

test(
  '009 真实 Electron 渠道凭据确认、模型发现、路由组、亲和遥测与冷却解除',
  {
    skip: process.platform !== 'win32',
    timeout: 240000,
  },
  async (t) => {
    const root = path.resolveresolveTestRoot("tests");
    assert.ok(isIsolatedFromRealProfile(root), 'test root must be isolated from host home');
    await fs.mkdir(root, { recursive: true });
    const dir = await fs.mkdtemp(path.join(root, 'phase3-switchboard-'));
    const home = path.join(dir, 'cli-home');
    const secret = randomBytes(24).toString('hex');
    const probe = { discover: 0, successful: 0, failed: 0, editedKey: 0, unauthorized: 0, magpie: 0 };
    const server = createServer(async (req, res) => {
      const chunks = [];
      for await (const part of req) chunks.push(part);
      const json = (code, row) => {
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(JSON.stringify(row));
      };
      if (req.headers.authorization === 'Bearer magpie') {
        ++probe.magpie;
        if (req.url === '/v1/models') return json(200, { data: [{ id: 'local-magpie-proof' }] });
        if (req.url === '/v1/magpie/quotas') return json(200, { data: [] });
        return json(404, {});
      }
      const edited = req.headers.authorization === 'Bearer ' + secret + '-edited';
      if (edited) ++probe.editedKey;
      if (!edited && req.headers.authorization !== 'Bearer ' + secret) {
        ++probe.unauthorized;
        return json(401, { error: 'unauthorized' });
      }
      if (req.url === '/v1/models') {
        ++probe.discover;
        return json(200, {
          data: [
            { id: 'fixture-model', reasoning: true, supported_reasoning_levels: ['low', 'high'] },
            { id: 'discovered-only' },
          ],
        });
      }
      if (req.url === '/v1/chat/completions') {
        const body = JSON.parse(Buffer.concat(chunks));
        if (body.model !== 'fixture-model') return json(400, { error: 'wrong fixture model' });
        if (body.messages.some((m) => JSON.stringify(m.content).includes('simulate-credit-exhaustion'))) {
          ++probe.failed;
          return json(402, { error: { message: 'insufficient balance' } });
        }
        ++probe.successful;
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(
          'data: ' +
            JSON.stringify({
              choices: [{ delta: { content: 'local-response' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 8, completion_tokens: 3 },
            }) +
            '\n\ndata: [DONE]\n\n',
        );
        return;
      }
      return json(404, {});
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    const isolate = {
      HOME: home,
      USERPROFILE: home,
      APPDATA: path.join(home, 'Roaming'),
      LOCALAPPDATA: path.join(home, 'Local'),
      CODEX_HOME: path.join(home, '.codex'),
      XDG_CONFIG_HOME: path.join(home, '.config'),
      TEMP: path.join(dir, 'temp'),
      TMP: path.join(dir, 'temp'),
      HLHAYA_PORTA_CLI_HOME: home,
    };
    const saved = new Map(Object.keys(isolate).map((k) => [k, process.env[k]]));
    const testEnv = { PORTA_BOARD_KEY: secret, PORTA_BOARD_ORIGIN: origin };
    for (const k of Object.keys(testEnv)) saved.set(k, process.env[k]);
    t.after(async () => {
      for (const [k, v] of saved)
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 180 });
    });
    await Promise.all([...new Set(Object.values(isolate))].map((p) => fs.mkdir(p, { recursive: true })));
    Object.assign(process.env, isolate, testEnv);
    const claudeDir = path.join(home, '.claude');
    await fs.mkdir(claudeDir);
    await fs.writeFile(path.join(claudeDir, 'settings.json'), '{\n  "fixtureOwner": "phase3-window"\n}\n');
    await fs.writeFile(
      path.join(dir, 'config.json'),
      JSON.stringify({
        channels: [
          {
            id: 'Legacy.1',
            name: 'Static legacy',
            protocol: 'openai-chat',
            baseUrl: origin,
            credentialRef: 'static-legacy',
            priority: 20,
            enabled: true,
            supportedModels: ['legacy-model'],
          },
        ],
        cliConfigHome: home,
        magpieOrigin: origin,
        policy: {
          mode: 'failover',
          failoverQueue: [],
          retryOnStatusCodes: [503],
          maxAttempts: 1,
          circuitBreaker: { cooldownMs: 100, failureThreshold: 2, halfOpenMaxCalls: 1 },
        },
      }),
    );
    const result = await runTestElectron(dir, 'phase3-switchboard', 'SWITCHBOARD_WINDOW_PASS');
    assert.equal(result.output.includes(secret), false, 'stdout 包含测试密钥');
    assert.equal(probe.discover, 2);
    assert.equal(probe.unauthorized, 0);
    assert.equal(probe.successful, 2);
    assert.equal(probe.editedKey, 3, '显式修改后仅用新密钥推理');
    assert.equal(probe.failed, 1);
    assert.equal(probe.magpie, 2);
    const data = path.join(dir, 'hlhaya_porta');
    const vault = new DatabaseSync(path.join(data, 'credentials.sqlite'), { readOnly: true });
    try {
      const row = vault
        .prepare('SELECT encrypted FROM vault WHERE ref=?')
        .get('switchboard/fixture-provider');
      assert.ok(row?.encrypted instanceof Uint8Array);
      assert.equal(Buffer.from(row.encrypted).includes(Buffer.from(secret)), false);
    } finally {
      vault.close();
    }
    for (const name of await fs.readdir(data)) {
      if (/\.sqlite(?:-wal|-shm)?$/.test(name))
        assert.equal((await fs.readFile(path.join(data, name))).includes(Buffer.from(secret)), false, name);
    }
    t.diagnostic(
      'DPAPI 原密钥发现命中 2 次；显式路由成功 2 次、模拟额度拒绝 1 次、Magpie 目录与配额读取各 1 次。本次已退出 PID ' +
        result.pids.join(', '),
    );
  },
);
