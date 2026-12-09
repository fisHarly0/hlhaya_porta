import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { end, fixture, folder, frame, post, readFrame, remove, waitRun } from './util.mjs';

test('035 Core：酒馆动态拼装零污染落盘、@Depth N 真插槽、编辑与多版本 Swipe、真 SSE 竞技场与只读工具协同', async (t) => {
  const wsDir = await folder();
  t.after(() => remove(wsDir));
  await mkdir(path.join(wsDir, 'src'), { recursive: true });
  await writeFile(path.join(wsDir, 'src', 'hello.ts'), 'export const hello = 42;\n', 'utf8');

  let regenCounter = 0;
  let arenaGateResolve;
  const arenaGate = new Promise((r) => {
    arenaGateResolve = r;
  });
  const f = await fixture(
    t,
    async (res, body) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const mdl = body.model;
      const lastMsg = body.messages.at(-1);

      if (mdl === 'arena-tool-model') {
        await arenaGate;
        const hasToolResult = body.messages.some((m) => m.role === 'tool');
        if (!hasToolResult) {
          res.write(
            'data: ' +
              JSON.stringify({
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: 'call_ro_1',
                          type: 'function',
                          function: {
                            name: 'list_directory',
                            arguments: JSON.stringify({ path: 'src' }),
                          },
                        },
                      ],
                    },
                  },
                ],
              }) +
              '\n\n',
          );
          res.end(
            'data: ' +
              JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) +
              '\n\ndata: [DONE]\n\n',
          );
          return;
        }
        res.write(frame({ content: 'TOOL_MODEL_FINAL_OK' }));
        end(res);
        return;
      }

      if (mdl === 'arena-write-guard') {
        await arenaGate;
        const hasToolResult = body.messages.some((m) => m.role === 'tool');
        if (!hasToolResult) {
          res.write(
            'data: ' +
              JSON.stringify({
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: 'call_bad_1',
                          type: 'function',
                          function: {
                            name: 'propose_file',
                            arguments: JSON.stringify({ relativePath: 'src/hack.ts', text: 'bad' }),
                          },
                        },
                      ],
                    },
                  },
                ],
              }) +
              '\n\n',
          );
          res.end(
            'data: ' +
              JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) +
              '\n\ndata: [DONE]\n\n',
          );
          return;
        }
        const toolErrText = JSON.stringify(lastMsg?.content ?? '');
        res.write(frame({ content: toolErrText.includes('ARENA_READ_ONLY_TOOLS') ? 'GUARD_VERIFIED' : 'GUARD_MISSED' }));
        end(res);
        return;
      }

      if (body.messages.some((m) => String(m.content).includes('SWIPE_TRIGGER'))) {
        regenCounter += 1;
        res.write(frame({ content: `SWIPE_REPLY_V${regenCounter}` }));
        end(res);
        return;
      }

      res.write(frame({ content: 'TAVERN_CLEAN_REPLY' }));
      end(res);
    },
    { trustedRoots: [wsDir] },
  );

  // 1. 酒馆动态拼装：DB 用户消息干净不含 [TAVERN_MODE]，上游真实收到 systemPrefix 与 @Depth N 插槽
  const sessRes = await f.api('/api/sessions', post({ title: 'Tavern Clean', model: 'gpt-5.4', workspacePath: wsDir }));
  assert.equal(sessRes.status, 201);
  const sid = sessRes.data.id;

  const t1 = await f.api(
    `/api/sessions/${sid}/turns`,
    post({
      clientTurnId: randomUUID(),
      text: '推开木门 SWIPE_TRIGGER',
      model: 'gpt-5.4',
      promptContext: {
        systemPrefix: 'SYSTEM_TAVERN_CARD_林雾',
        depthInjections: [
          { role: 'system', depth: 1, content: 'LORE_AT_DEPTH_1' },
          { role: 'system', depth: 0, content: 'AUTHORS_NOTE_AT_DEPTH_0' },
        ],
        assistantPrefill: '林雾抬起眼帘：',
        temperature: 0.7,
      },
    }),
  );
  assert.equal(t1.status, 201);
  await waitRun(f.api, t1.data.run.runId, 'completed');

  const detail1 = await f.api(`/api/sessions/${sid}`);
  const userMsg = detail1.data.messages.find((m) => m.role === 'user');
  const assistantMsg = detail1.data.messages.find((m) => m.role === 'assistant');
  assert.equal(userMsg.parts[0].text, '推开木门 SWIPE_TRIGGER');
  assert.doesNotMatch(userMsg.parts[0].text, /\[TAVERN_MODE\]/);
  assert.equal(assistantMsg.parts[0].text, 'SWIPE_REPLY_V1');

  const req1 = f.up.requests[0];
  assert.equal(req1.temperature, 0.7);
  assert.equal(req1.messages[0].role, 'system');
  assert.match(req1.messages[0].content, /SYSTEM_TAVERN_CARD_林雾/);
  assert.deepEqual(
    req1.messages.slice(1).map((m) => [m.role, m.content]),
    [
      ['system', 'LORE_AT_DEPTH_1'],
      ['user', '推开木门 SWIPE_TRIGGER'],
      ['system', 'AUTHORS_NOTE_AT_DEPTH_0'],
      ['user', '[回复起始引导]\n请自然承接以下开头展开：林雾抬起眼帘：'],
    ],
  );

  // 2. 消息编辑持久化 + FTS5 同步更新
  const edited = await f.api(
    `/api/sessions/${sid}/messages/${userMsg.id}/edit`,
    post({ text: '推开铜铃木门 EDITED_FTS_TOKEN SWIPE_TRIGGER' }),
  );
  assert.equal(edited.status, 200);
  const editedUser = edited.data.messages.find((m) => m.id === userMsg.id);
  assert.equal(editedUser.parts[0].text, '推开铜铃木门 EDITED_FTS_TOKEN SWIPE_TRIGGER');
  const ftsEdited = await f.api('/api/sessions/search?query=EDITED_FTS_TOKEN');
  assert.equal(ftsEdited.data.length, 1);

  // 3. 多版本 Swipe：regenerate -> prev -> next
  const swipedRegen = await f.api(
    `/api/sessions/${sid}/messages/${assistantMsg.id}/swipe`,
    post({
      action: 'regenerate',
      model: 'gpt-5.4',
      promptContext: { systemPrefix: 'SYSTEM_TAVERN_CARD_林雾' },
    }),
  );
  assert.equal(swipedRegen.status, 200);
  const afterRegenMsg = swipedRegen.data.messages.find((m) => m.id === assistantMsg.id);
  assert.equal(afterRegenMsg.swipeCount, 2);
  assert.equal(afterRegenMsg.activeSwipeIndex, 1);
  assert.equal(afterRegenMsg.parts[0].text, 'SWIPE_REPLY_V2');

  const swipedPrev = await f.api(
    `/api/sessions/${sid}/messages/${assistantMsg.id}/swipe`,
    post({ action: 'prev' }),
  );
  assert.equal(swipedPrev.status, 200);
  const prevMsg = swipedPrev.data.messages.find((m) => m.id === assistantMsg.id);
  assert.equal(prevMsg.activeSwipeIndex, 0);
  assert.equal(prevMsg.parts[0].text, 'SWIPE_REPLY_V1');

  const swipedNext = await f.api(
    `/api/sessions/${sid}/messages/${assistantMsg.id}/swipe`,
    post({ action: 'next' }),
  );
  assert.equal(swipedNext.status, 200);
  assert.equal(swipedNext.data.messages.find((m) => m.id === assistantMsg.id).parts[0].text, 'SWIPE_REPLY_V2');

  // 4. Arena 真 SSE 流 + 只读工具调用 + 非只读工具拦截
  const arenaStart = await f.api(
    `/api/sessions/${sid}/arena`,
    post({
      clientTurnId: randomUUID(),
      text: '检查 src 目录内容',
      models: ['arena-tool-model', 'arena-write-guard'],
      enableTools: true,
    }),
  );
  assert.equal(arenaStart.status, 201);
  const groupId = arenaStart.data.arenaGroupId;

  const sseRes = await fetch(`${f.daemon.url}/api/sessions/${sid}/arena/${groupId}/events`, {
    headers: { 'X-Porta-Token': f.token, Accept: 'text/event-stream' },
  });
  assert.equal(sseRes.status, 200);
  const nextFrame = readFrame(sseRes.body.getReader());
  const firstEv = await nextFrame();
  assert.equal(firstEv?.type, 'snapshot');
  arenaGateResolve();
  const events = [firstEv];
  for (;;) {
    const ev = await nextFrame();
    if (!ev) break;
    events.push(ev);
    if (ev.type === 'group_done') break;
  }

  assert.ok(events.some((e) => e.type === 'snapshot'));
  assert.ok(events.some((e) => e.type === 'candidate_tool' && e.toolName === 'list_directory' && e.status === 'completed'));
  assert.ok(events.some((e) => e.type === 'candidate_tool' && e.toolName === 'propose_file' && e.status === 'failed'));
  assert.ok(events.some((e) => e.type === 'candidate_delta'));
  assert.ok(events.some((e) => e.type === 'candidate_done'));
  const groupDone = events.find((e) => e.type === 'group_done');
  assert.ok(groupDone);
  assert.equal(groupDone.group.candidates.find((c) => c.model === 'arena-tool-model').text, 'TOOL_MODEL_FINAL_OK');
  assert.equal(groupDone.group.candidates.find((c) => c.model === 'arena-write-guard').text, 'GUARD_VERIFIED');
});
