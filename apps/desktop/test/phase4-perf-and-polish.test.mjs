import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '@hlhaya-porta/core';
import { git } from './file-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

test(
  '024 正式窗口：620 条消息按需窗口化渲染、日夜双主题校准、Ctrl+K 全动作直达与 Escape 关闭栈',
  { skip: process.platform !== 'win32', timeout: 240000 },
  async (t) => {
    const base = resolveTestRoot("tests");
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, 'perf-polish-024-'));
    const repo = path.join(dir, 'repo');
    const dataDir = path.join(dir, 'hlhaya_porta');
    t.after(() => fs.rm(dir, { force: true, recursive: true, maxRetries: 8, retryDelay: 200 }));

    await fs.mkdir(path.join(repo, 'docs'), { recursive: true });
    await fs.mkdir(dataDir, { recursive: true });
    await fs.mkdir(path.join(dir, 'electron-user'), { recursive: true });
    await fs.writeFile(path.join(repo, 'docs/readme.md'), '# 2.0 旗舰验收\n', 'utf8');
    git(repo, 'init', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, 'commit', '-m', 'Init 024 repo');

    // 预灌注 620 条历史消息到桌面宿主数据库
    {
      const store = new Store(path.join(dataDir, 'core.sqlite'));
      const sess = store.create('620条长会话窗口化实测', 'gpt-5.4', repo);
      const db = store.rawDb();
      const baseTs = Date.now() - 1000_000;
      store.write(() => {
        const insMsg = db.prepare('INSERT INTO messages VALUES(?, ?, ?, ?, ?, ?)');
        const insPart = db.prepare('INSERT INTO message_parts(message_id, payload) VALUES(?, ?)');
        for (let i = 1; i <= 620; i++) {
          const mid = randomUUID();
          insMsg.run(
            mid,
            sess.id,
            i,
            i % 2 === 1 ? 'user' : 'assistant',
            'committed',
            new Date(baseTs + i * 500).toISOString(),
          );
          insPart.run(mid, JSON.stringify({ type: 'text', text: `长会话历史消息 #${i}` }));
        }
      });
      store.close();
    }

    await fs.writeFile(
      path.join(dir, 'config.json'),
      JSON.stringify({
        trustedRoots: [repo],
        channels: [
          {
            id: 'local-024',
            name: 'Local 024',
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
          primaryChannelId: 'local-024',
          failoverQueue: ['local-024'],
          maxAttempts: 1,
          retryOnStatusCodes: [],
          circuitBreaker: { failureThreshold: 3, cooldownMs: 200, halfOpenMaxCalls: 1 },
        },
      }),
      'utf8',
    );

    const { pids } = await runTestElectron(dir, 'phase4-024', 'PERF_POLISH_WINDOW_PASS');
    t.diagnostic('024 实窗已退出 PID ' + pids.join(', '));
  },
);
