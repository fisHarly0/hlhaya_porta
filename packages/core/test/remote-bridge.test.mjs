import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { startDaemon } from '@hlhaya-porta/core';
import { folder, remove, waitRun } from './util.mjs';

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

test('023 Core：受控远程审批桥拒绝明文公网端点、丢弃未配对消息、6位单次配对、SafeMode/错码/前像漂移/重放全拦截与单次批准生效', async (t) => {
  const dir = await folder();
  const repo = path.join(dir, 'repo');
  await fs.mkdir(path.join(repo, 'src'), { recursive: true });

  const initialCode = 'export const FEATURE_ENABLED = false;\n';
  const proposedCode = 'export const FEATURE_ENABLED = true;\n';
  await fs.writeFile(path.join(repo, 'src/flag.ts'), initialCode, 'utf8');

  // 模拟 IM Bot 服务端（兼容 Telegram getUpdates / sendMessage）
  let nextUpdateId = 1;
  const inboundQueue = [];
  const outboundMessages = [];
  const botSecret = 'bot-tok-' + randomUUID();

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
      const batch = inboundQueue.filter((u) => u.update_id >= offset);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: batch }));
      return;
    }
    if (url.endsWith('/sendMessage')) {
      outboundMessages.push({ chatId: String(body.chat_id), text: String(body.text) });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: { message_id: outboundMessages.length } }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  imServer.listen(0, '127.0.0.1');
  await once(imServer, 'listening');
  const imOrigin = `http://127.0.0.1:${imServer.address().port}`;

  function pushIm(chatId, text) {
    inboundQueue.push({
      update_id: nextUpdateId++,
      message: { chat: { id: chatId }, text },
    });
  }

  // 模拟模型上游：首轮发起 propose_file 审批，审批通过后完成回合
  const llmServer = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    const last = body.messages?.at(-1);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const frame = (delta, reason = null) =>
      `data: ${JSON.stringify({ choices: [{ delta, finish_reason: reason }] })}\n\n`;
    if (last?.role !== 'tool') {
      res.end(
        frame(
          {
            tool_calls: [
              {
                index: 0,
                id: 'call_flag_1',
                function: {
                  name: 'propose_file',
                  arguments: JSON.stringify({
                    file: 'src/flag.ts',
                    replacement: proposedCode,
                    expectedHash: sha256(initialCode),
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
    res.end(frame({ content: 'REMOTE_APPROVAL_DONE' }, 'stop') + 'data: [DONE]\n\n');
  });
  llmServer.listen(0, '127.0.0.1');
  await once(llmServer, 'listening');
  const llmOrigin = `http://127.0.0.1:${llmServer.address().port}`;

  const gateway = new RelayGateway(
    [
      {
        id: 'rb-ch',
        name: 'Loopback Channel',
        protocol: 'openai-chat',
        baseUrl: llmOrigin,
        credentialRef: 'local-no-key',
        noKey: true,
        enabled: true,
        priority: 1,
        supportedModels: ['gpt-5.4'],
      },
    ],
    {
      mode: 'failover',
      primaryChannelId: 'rb-ch',
      failoverQueue: ['rb-ch'],
      retryOnStatusCodes: [],
      maxAttempts: 1,
      circuitBreaker: { failureThreshold: 3, cooldownMs: 500, halfOpenMaxCalls: 1 },
    },
    async () => 'unused',
  );

  const token = 'boot-023-' + randomUUID();
  const daemon = await startDaemon({
    databaseFile: path.join(dir, 'core.sqlite'),
    bootToken: token,
    gateway,
    trustedRoots: [repo],
    mediaCredential: async (ref) => (ref === 'remote-bridge/bot' ? botSecret : undefined),
  });

  t.after(async () => {
    await daemon.close();
    imServer.closeAllConnections();
    imServer.close();
    llmServer.closeAllConnections();
    llmServer.close();
    await remove(dir);
  });

  async function api(p, body) {
    const res = await fetch(daemon.url + p, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const bodyJson = await res.json();
    return { status: res.status, body: bodyJson, ...bodyJson };
  }

  // 1. 拒绝非回环明文 http:// 远程地址
  const insecureRes = await api('/api/remote-bridge/config', {
    enabled: true,
    apiBaseUrl: 'http://im.example.invalid',
  });
  assert.equal(insecureRes.status, 400);
  assert.equal(insecureRes.body.error.code, 'INSECURE_REMOTE_ENDPOINT');

  // 2. 开启回环模拟 IM 桥并生成 6 位配对码
  const cfgRes = await api('/api/remote-bridge/config', {
    enabled: true,
    apiBaseUrl: imOrigin,
    pollIntervalMs: 60_000,
  });
  assert.equal(cfgRes.status, 200);
  assert.equal(cfgRes.body.data.hasBotToken, true);

  const pairRes = await api('/api/remote-bridge/pair-code', {});
  assert.equal(pairRes.status, 201);
  const pairCode = pairRes.body.data.code;
  assert.match(pairCode, /^\d{6}$/);

  // 3. 未配对陌生人发消息 -> 零回复静默丢弃并记安全审计
  pushIm('999888', '/status');
  pushIm('999888', '/pair 000000');
  let st = (await api('/api/remote-bridge/poll-once', {})).body.data;
  assert.equal(st.pairedChatId, null);
  assert.equal(
    outboundMessages.filter((m) => m.chatId === '999888').length,
    0,
    '未配对账号不得收到任何出站消息',
  );
  assert.ok(st.audit.some((a) => a.event === 'unpaired_dropped' && a.chatId === '999888'));

  // 4. 合法用户使用 6 位配对码单次绑定成功；第三者重放同一配对码被拒
  pushIm('777001', `/pair ${pairCode}`);
  pushIm('999888', `/pair ${pairCode}`);
  st = (await api('/api/remote-bridge/poll-once', {})).body.data;
  assert.equal(st.pairedChatId, '777001');
  assert.equal(outboundMessages.filter((m) => m.chatId === '999888').length, 0);
  assert.ok(outboundMessages.some((m) => m.chatId === '777001' && m.text.includes('配对成功')));

  // 5. 创建会话并触发待审批文件修改 -> 自动向已配对账号推送脱敏审批与 6 位前像确认码
  const sessRes = await api('/api/sessions', { title: '远程审批会话', workspacePath: repo });
  const sid = sessRes.body.data.id;
  const turnRes = await api(`/api/sessions/${sid}/turns`, {
    clientTurnId: randomUUID(),
    text: '开启 FEATURE_ENABLED',
    model: 'gpt-5.4',
  });
  const runId = turnRes.body.data.run.runId;
  await waitRun(api, runId, 'waiting_approval');

  await api('/api/remote-bridge/poll-once', {});
  const pushMsg = outboundMessages.find((m) => m.text.includes('[Porta 待审批]'));
  assert.ok(pushMsg, '已推送待审批消息');
  const idMatch = /ID:\s*([0-9a-f-]{36})/i.exec(pushMsg.text);
  const codeMatch = /确认码:\s*([A-Z0-9]{6})/.exec(pushMsg.text);
  assert.ok(idMatch && codeMatch, '推送消息包含审批 ID 与 6 位前像确认码');
  const approvalId = idMatch[1];
  const confirmCode = codeMatch[1];

  // 6. 错误确认码被拒绝
  pushIm('777001', `/approve ${approvalId} WRONGC`);
  st = (await api('/api/remote-bridge/poll-once', {})).body.data;
  assert.ok(st.audit.some((a) => a.event === 'rejected_bad_code'));

  // 7. Safe Mode 开启时远程批准被拒绝
  await api(`/api/sessions/${sid}/extensions/safe-mode`, { enabled: true });
  pushIm('777001', `/approve ${approvalId} ${confirmCode}`);
  st = (await api('/api/remote-bridge/poll-once', {})).body.data;
  assert.ok(st.audit.some((a) => a.event === 'rejected_safe_mode'));
  await api(`/api/sessions/${sid}/extensions/safe-mode`, { enabled: false });

  // 8. 磁盘目标文件前像被外部篡改 -> 确认码失效拒绝批准
  await fs.writeFile(path.join(repo, 'src/flag.ts'), '// tampered on disk\n', 'utf8');
  pushIm('777001', `/approve ${approvalId} ${confirmCode}`);
  st = (await api('/api/remote-bridge/poll-once', {})).body.data;
  assert.ok(st.audit.some((a) => a.event === 'rejected_preimage_stale'));

  // 9. 恢复磁盘原前像 -> 正确确认码单次批准成功并落盘；再次重放同一指令被拒
  await fs.writeFile(path.join(repo, 'src/flag.ts'), initialCode, 'utf8');
  pushIm('777001', `/approve ${approvalId} ${confirmCode}`);
  st = (await api('/api/remote-bridge/poll-once', {})).body.data;
  assert.ok(st.audit.some((a) => a.event === 'approved_remote'));

  await waitRun(api, runId, 'completed');
  assert.equal(await fs.readFile(path.join(repo, 'src/flag.ts'), 'utf8'), proposedCode);

  pushIm('777001', `/approve ${approvalId} ${confirmCode}`);
  st = (await api('/api/remote-bridge/poll-once', {})).body.data;
  assert.ok(st.audit.some((a) => a.event === 'rejected_replay_or_stale'));
});
