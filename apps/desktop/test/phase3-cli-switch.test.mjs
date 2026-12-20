import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import * as fs from 'node:fs/promises';
import { createServer } from 'node:http';
import { runTestElectron } from './run-test-electron.mjs';
import { createPrivateTestDirectory } from '../../../scripts/test-private-directory.mjs';
import { frontModels, writeFixture } from './phase3-cli-switch-fixture.mjs';
import { isIsolatedFromRealProfile, resolveTestRoot } from '../../../scripts/portable-paths.mjs';

test(
  '009/014 正式 Windows 开关台逐文件确认、Profile、令牌轮换和六客户端原生恢复',
  { skip: process.platform !== 'win32', timeout: 330000 },
  async (t) => {
    const base = path.resolveresolveTestRoot("tests");
    assert.ok(isIsolatedFromRealProfile(base), 'test root must be isolated from host home');
    await fs.mkdir(base, { recursive: true });
    const dir = createPrivateTestDirectory(base, 'cli-switch-window-');
    const home = path.join(dir, 'client-home'),
      previous = {};
    for (const [key, suffix] of Object.entries({
      HOME: '',
      USERPROFILE: '',
      APPDATA: 'AppData/Roaming',
      LOCALAPPDATA: 'AppData/Local',
      CODEX_HOME: '.codex',
      XDG_CONFIG_HOME: '.config',
      TEMP: 'tmp',
      TMP: 'tmp',
      HLHAYA_PORTA_CLI_HOME: '',
    })) {
      previous[key] = process.env[key];
      const value = path.join(home, suffix);
      await fs.mkdir(value, { recursive: true });
      process.env[key] = value;
    }
    const calls = [];
    const server = createServer((req, res) => {
      calls.push({ method: req.method, path: req.url?.split('?')[0] });
      if (req.method === 'GET' && req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: frontModels.map((id) => ({ id })) }));
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    t.after(async () => {
      await new Promise((resolve) => server.close(resolve));
      for (const [k, old] of Object.entries(previous)) {
        if (old === undefined) delete process.env[k];
        else process.env[k] = old;
      }
      if (path.dirname(dir).toLowerCase() === base.toLowerCase())
        await fs.rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    await writeFixture(home);
    await fs.writeFile(
      path.join(dir, 'config.json'),
      JSON.stringify({
        trustedRoots: [],
        policy: {
          mode: 'failover',
          primaryChannelId: 'cli-models',
          failoverQueue: ['cli-models'],
          maxAttempts: 1,
          retryOnStatusCodes: [],
          circuitBreaker: { failureThreshold: 2, cooldownMs: 100, halfOpenMaxCalls: 1 },
        },
        cliConfigHome: home,
        channels: [
          {
            id: 'cli-models',
            name: 'CLI configuration fixture',
            protocol: 'openai-chat',
            baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
            credentialRef: 'fixture-ref',
            enabled: true,
            priority: 1,
            supportedModels: frontModels,
          },
        ],
      }),
    );
    const { pids, output } = await runTestElectron(dir, 'phase3-cli-switch', 'CLI_SWITCH_WINDOW_PASS');
    assert.ok(pids.length >= 2);
    const rotateMs = Number(output.match(/^CLI_ROTATE_MS (\d+)$/m)?.[1]);
    assert.ok(Number.isFinite(rotateMs) && rotateMs > 0, '未记录六客户端磁盘发布回执耗时');
    assert.equal(calls.filter((c) => c.method !== 'GET').length, 0);
    assert.ok(!/porta-gw-[a-f0-9]{24,}/i.test(output));
    t.diagnostic(
      '六客户端授权、取消、前像冲突、切模、快照、轮换、还原已验证；本次退出 PID ' +
        pids.join(', ') +
        '；轮换回执 ' + rotateMs + ' ms；上游生成请求 0',
    );
  },
);
