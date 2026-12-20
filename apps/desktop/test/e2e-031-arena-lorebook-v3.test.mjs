import assert from 'node:assert/strict';
import { execFile as execFileCb } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { runTestElectron } from './run-test-electron.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

const execFile = promisify(execFileCb);
const TEST_BASE = resolveTestRoot("tests");

test('031 正式窗口：一问多模同屏竞速采纳、高阶世界书编辑面板、单 Hunk 精确退回与 90 天缓存省钱热力看板', async (t) => {
  await mkdir(TEST_BASE, { recursive: true });
  const dir = await mkdtemp(path.join(TEST_BASE, 'arena-031-'));
  const repo = path.join(dir, 'repo');
  await mkdir(path.join(repo, 'src'), { recursive: true });
  await execFile('git', ['init'], { cwd: repo });
  await execFile('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
  await execFile('git', ['config', 'user.name', 'Test'], { cwd: repo });

  const baseCode = [
    'export const alpha = 1;',
    'export const keepLineA = true;',
    'export const keepLineB = true;',
    'export const keepLineC = true;',
    'export const keepLineD = true;',
    'export const omega = 2;',
    '',
  ].join('\n');
  await writeFile(path.join(repo, 'src', 'demo.ts'), baseCode, 'utf8');
  await execFile('git', ['add', '.'], { cwd: repo });
  await execFile('git', ['commit', '-m', 'base'], { cwd: repo });

  const modifiedCode = [
    'export const alpha = 100;',
    'export const keepLineA = true;',
    'export const keepLineB = true;',
    'export const keepLineC = true;',
    'export const keepLineD = true;',
    'export const omega = 200;',
    '',
  ].join('\n');
  await writeFile(path.join(repo, 'src', 'demo.ts'), modifiedCode, 'utf8');

  const mockUpstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (req.url?.includes('/chat/completions')) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const mdl = body.model || 'gpt-5.4';
      const reply = `【${mdl} 方案】采用隔离 partition 与严格 CSP 的零泄露渲染路径。`;
      res.write(
        `data: ${JSON.stringify({
          id: 'arena-chat',
          model: mdl,
          choices: [{ index: 0, delta: { content: reply }, finish_reason: null }],
        })}\n\n`,
      );
      res.write(
        `data: ${JSON.stringify({
          id: 'arena-chat',
          model: mdl,
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          usage: {
            prompt_tokens: 4000,
            prompt_tokens_details: { cached_tokens: 3200 },
            completion_tokens: 120,
            total_tokens: 4120,
          },
        })}\n\n`,
      );
      res.end('data: [DONE]\n\n');
      return;
    }
    res.writeHead(404).end();
  });

  mockUpstream.listen(0, '127.0.0.1');
  await once(mockUpstream, 'listening');
  const mockOrigin = `http://127.0.0.1:${mockUpstream.address().port}`;

  try {
    await writeFile(
      path.join(dir, 'config.json'),
      JSON.stringify({
        trustedRoots: [repo],
        channels: [
          {
            id: 'c-arena-031',
            name: 'Arena Gateway',
            protocol: 'openai-chat',
            baseUrl: mockOrigin + '/v1',
            credentialRef: 'no-key',
            noKey: true,
            enabled: true,
            priority: 1,
            supportedModels: ['gpt-5.4', 'gpt-4.1'],
          },
        ],
        policy: {
          mode: 'failover',
          primaryChannelId: 'c-arena-031',
          failoverQueue: ['c-arena-031'],
          maxAttempts: 1,
          retryOnStatusCodes: [],
          circuitBreaker: { failureThreshold: 3, cooldownMs: 200, halfOpenMaxCalls: 1 },
        },
      }),
      'utf8',
    );

    const { output, pids } = await runTestElectron(dir, 'phase5-031', 'ARENA_LOREBOOK_V3_031_OK');
    assert.match(output, /ARENA_LOREBOOK_V3_031_OK/);

    const finalDisk = await readFile(path.join(repo, 'src', 'demo.ts'), 'utf8');
    assert.match(finalDisk, /alpha = 100;/);
    assert.match(finalDisk, /omega = 2;/);
    t.diagnostic('031 实窗已退出 PID ' + pids.join(', '));
  } finally {
    mockUpstream.closeAllConnections();
    await new Promise((r) => mockUpstream.close(r));
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});
