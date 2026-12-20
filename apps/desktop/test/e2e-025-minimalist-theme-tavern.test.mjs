import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { git } from './file-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

test(
  '025 正式窗口：无框极简布局、跟随系统与手动终端黑夜边界、开源致谢弹窗及酒馆故事模式验证',
  { skip: process.platform !== 'win32', timeout: 180000 },
  async (t) => {
    const base = resolveTestRoot("tests");
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, 'minimalist-025-'));
    const repo = path.join(dir, 'repo');
    const dataDir = path.join(dir, 'hlhaya_porta');
    t.after(() => fs.rm(dir, { force: true, recursive: true, maxRetries: 8, retryDelay: 200 }));

    await fs.mkdir(repo, { recursive: true });
    await fs.mkdir(dataDir, { recursive: true });
    await fs.mkdir(path.join(dir, 'electron-user'), { recursive: true });
    await fs.writeFile(path.join(repo, 'README.md'), '# 025 Minimalist Gate\n', 'utf8');
    git(repo, 'init', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, 'commit', '-m', 'Init 025 repo');

    await fs.writeFile(
      path.join(dir, 'config.json'),
      JSON.stringify({
        trustedRoots: [repo],
        channels: [
          {
            id: 'local-025',
            name: 'Local 025',
            protocol: 'openai-chat',
            baseUrl: 'http://127.0.0.1:9',
            credentialRef: 'local-no-key',
            noKey: true,
            enabled: true,
            priority: 1,
            supportedModels: ['gpt-5.4'],
          },
        ],
        policy: {
          mode: 'failover',
          primaryChannelId: 'local-025',
          failoverQueue: ['local-025'],
          maxAttempts: 1,
          retryOnStatusCodes: [],
          circuitBreaker: { failureThreshold: 3, cooldownMs: 200, halfOpenMaxCalls: 1 },
        },
      }),
      'utf8',
    );

    const { pids } = await runTestElectron(dir, 'phase5-025', 'MINIMALIST_TAVERN_WINDOW_PASS');
    t.diagnostic('025 实窗已退出 PID ' + pids.join(', '));
  },
);
