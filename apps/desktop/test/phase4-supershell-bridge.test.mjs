import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { git } from './file-fixture.mjs';
import { writeFixture } from './phase3-cli-switch-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

test(
  '023 正式窗口：托盘秒切 CLI Profile、解除冷却、速问悬浮小窗展开主会话，及 DPAPI 受控远程审批桥配对与确认码批准',
  { skip: process.platform !== 'win32', timeout: 240000 },
  async (t) => {
    const base = resolveTestRoot("tests");
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, 'supershell-023-'));
    const repo = path.join(dir, 'repo');
    const cliHome = path.join(dir, 'cli-home');
    t.after(() => fs.rm(dir, { force: true, recursive: true, maxRetries: 8, retryDelay: 200 }));

    await fs.mkdir(path.join(repo, 'src'), { recursive: true });
    await fs.mkdir(cliHome, { recursive: true });
    await fs.mkdir(path.join(dir, 'electron-user'), { recursive: true });
    await writeFixture(cliHome);

    const beforeFile = 'export const REMOTE_OK = false;\n';
    const afterFile = 'export const REMOTE_OK = true;\n';
    await fs.writeFile(path.join(repo, 'src/remote.ts'), beforeFile, 'utf8');
    git(repo, 'init', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, 'commit', '-m', 'Init remote repo');

    // 模拟 IM Bot 服务端
    const botSecret = 'dpapi-bot-' + randomUUID();
    let nextUpdateId = 1;
    const inboundQueue = [];
    const sentMessages = [];
    const imServer = createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      const url = req.url ?? '';
      if (!url.startsWith(`/bot${encodeURIComponent(botSecret)}/`)) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false }));
        return;
      }
      if (url.endsWith('/getUpdates')) {
        const offset = Number(body.offset ?? 0);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: inboundQueue.filter((u) => u.update_id >= offset) }));
        return;
      }
      if (url.endsWith('/sendMessage')) {
        sentMessages.push({ chatId: String(body.chat_id), text: String(body.text) });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: { message_id: sentMessages.length } }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    imServer.listen(0, '127.0.0.1');
    await once(imServer, 'listening');
    t.after(() => {
      imServer.closeAllConnections();
      imServer.close();
    });
    const imOrigin = `http://127.0.0.1:${imServer.address().port}`;

    // 模拟 LLM 上游
    const llmServer = createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      if (body.model === 'cooldown-probe') {
        res.writeHead(429, {
          'content-type': 'application/json',
          'retry-after': '120',
        });
        res.end(JSON.stringify({ error: { message: 'rate limit exceeded' } }));
        return;
      }

      const last = body.messages?.at(-1);
      const allText = JSON.stringify(body.messages ?? []);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const frame = (delta, reason = null) =>
        `data: ${JSON.stringify({ choices: [{ delta, finish_reason: reason }] })}\n\n`;

      if (allText.includes('PROPOSE_REMOTE_EDIT') && last?.role !== 'tool') {
        res.end(
          frame(
            {
              tool_calls: [
                {
                  index: 0,
                  id: 'remote_edit_1',
                  function: {
                    name: 'propose_file',
                    arguments: JSON.stringify({
                      file: 'src/remote.ts',
                      replacement: afterFile,
                      expectedHash: sha256(beforeFile),
                    }),
                  },
                },
              ],
            },
            'tool_calls',
          ) + 'data: [DONE]\n\n',
        );
        return;
      }

      res.end(frame({ content: 'QUICK_ASK_STREAM_OK' }, 'stop') + 'data: [DONE]\n\n');
    });
    llmServer.listen(0, '127.0.0.1');
    await once(llmServer, 'listening');
    t.after(() => {
      llmServer.closeAllConnections();
      llmServer.close();
    });
    const llmOrigin = `http://127.0.0.1:${llmServer.address().port}`;

    await fs.writeFile(
      path.join(dir, 'supershell-meta.json'),
      JSON.stringify({ repo, imOrigin, botSecret }),
      'utf8',
    );

    await fs.writeFile(
      path.join(dir, 'config.json'),
      JSON.stringify({
        trustedRoots: [repo],
        cliConfigHome: cliHome,
        channels: [
          {
            id: 'ss-up',
            name: 'Supershell Upstream',
            protocol: 'openai-chat',
            baseUrl: llmOrigin,
            credentialRef: 'local-no-key',
            noKey: true,
            enabled: true,
            priority: 1,
            supportedModels: ['gpt-5.4', 'cooldown-probe'],
          },
        ],
        policy: {
          mode: 'failover',
          primaryChannelId: 'ss-up',
          failoverQueue: ['ss-up'],
          maxAttempts: 2,
          retryOnStatusCodes: [429],
          circuitBreaker: { failureThreshold: 3, cooldownMs: 200, halfOpenMaxCalls: 1 },
        },
      }),
      'utf8',
    );

    // 后台协作者：监控场景旗标文件并向模拟 IM 投递未配对消息、配对码及错码/正确确认码
    let stopWatcher = false;
    const watcherTask = (async () => {
      let pairHandled = false;
      let approvalHandled = false;
      while (!stopWatcher) {
        if (!pairHandled) {
          const code = await fs.readFile(path.join(dir, 'step-pair-ready.flag'), 'utf8').catch(() => '');
          if (code) {
            pairHandled = true;
            inboundQueue.push({
              update_id: nextUpdateId++,
              message: { chat: { id: '999000' }, text: '/status' },
            });
            inboundQueue.push({
              update_id: nextUpdateId++,
              message: { chat: { id: '777001' }, text: `/pair ${code.trim()}` },
            });
            await fs.writeFile(path.join(dir, 'step-pair-queued.flag'), '1', 'utf8');
          }
        }
        if (!approvalHandled) {
          const pushed = await fs
            .stat(path.join(dir, 'step-approval-pushed.flag'))
            .then(() => true)
            .catch(() => false);
          if (pushed) {
            const msg = sentMessages.find((m) => m.text.includes('[Porta 待审批]'));
            if (msg) {
              approvalHandled = true;
              const idMatch = /ID:\s*([0-9a-f-]{36})/i.exec(msg.text);
              const codeMatch = /确认码:\s*([A-Z0-9]{6})/.exec(msg.text);
              inboundQueue.push({
                update_id: nextUpdateId++,
                message: { chat: { id: '777001' }, text: `/approve ${idMatch[1]} BAD000` },
              });
              inboundQueue.push({
                update_id: nextUpdateId++,
                message: { chat: { id: '777001' }, text: `/approve ${idMatch[1]} ${codeMatch[1]}` },
              });
              await fs.writeFile(path.join(dir, 'step-approval-commands-queued.flag'), '1', 'utf8');
            }
          }
        }
        await new Promise((r) => setTimeout(r, 50));
      }
    })();

    try {
      const { pids } = await runTestElectron(
        dir,
        'phase4-supershell-bridge',
        'SUPERSHELL_BRIDGE_WINDOW_PASS',
      );
      t.diagnostic('023 实窗已退出 PID ' + pids.join(', '));
    } finally {
      stopWatcher = true;
      await watcherTask;
    }

    // 验证未配对账号零回复、目标文件经远程批准已落盘，且 SQLite 库内零明文 Bot Token
    assert.equal(sentMessages.filter((m) => m.chatId === '999000').length, 0);
    assert.equal(await fs.readFile(path.join(repo, 'src/remote.ts'), 'utf8'), afterFile);
    const coreBytes = await fs.readFile(path.join(dir, 'hlhaya_porta', 'core.sqlite'));
    const vaultBytes = await fs.readFile(path.join(dir, 'hlhaya_porta', 'credentials.sqlite'));
    assert.equal(coreBytes.includes(Buffer.from(botSecret)), false, 'core.sqlite 不含明文 Bot 凭据');
    assert.equal(vaultBytes.includes(Buffer.from(botSecret)), false, 'credentials.sqlite 仅存 DPAPI 密文');
  },
);
