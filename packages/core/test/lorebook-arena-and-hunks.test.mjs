import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  applyDisplayRegexRules,
  computeDiffHunks,
  evaluateLorebook,
  isSafeLorebookRegex,
  reconstructBaseFromGitPatch,
  revertSingleDiffHunk,
} from '../dist/index.js';
import { end, fixture, frame, post, waitRun } from './util.mjs';

test('031 Core：高阶世界书 A<->B 互引防死循环、@Depth 落点、ReDoS 降级、多模竞技场上下文纯净度与单 Hunk 回退', async (t) => {
  // 1. 世界书互引环（A 唤醒 B，B 唤醒 A）+ @Depth + Token 预算裁剪 + ReDoS 降级
  assert.equal(isSafeLorebookRegex('(a+)+$'), false, '嵌套量词 ReDoS 必须被拦截');
  assert.equal(isSafeLorebookRegex('((a|aa))+$'), false, '多层分组分支嵌套量词 ReDoS 必须被拦截');
  assert.equal(isSafeLorebookRegex('(a?)+$'), false, '可选分组重复 ReDoS 必须被拦截');
  assert.equal(isSafeLorebookRegex('(a?){28}b'), false, '有界可选分组重复必须被拦截');
  assert.equal(isSafeLorebookRegex('a{99999}'), false, '超大上界量词必须被拦截');
  assert.equal(isSafeLorebookRegex('.*.*b'), false, '双通配多项式回溯必须被拦截');
  assert.equal(isSafeLorebookRegex('a+a+b'), false, '紧邻重复量词必须被拦截');
  assert.equal(isSafeLorebookRegex('a+(a)+b'), false, '括号包裹紧邻重复量词必须被拦截');
  assert.equal(isSafeLorebookRegex('(a)+(a)+b'), false, '双括号紧邻重复量词必须被拦截');
  assert.equal(isSafeLorebookRegex('a+b?a+c'), false, '可选分隔符桥接重复量词必须被拦截');
  assert.equal(isSafeLorebookRegex('[^b]*x[^b]*x[^b]*y'), false, '多重取反字符类多项式回溯必须被拦截');
  assert.equal(isSafeLorebookRegex('[a-z]+x[a-z]+y'), false, '未锚定重叠双重复量词三次方回溯必须被拦截');
  assert.equal(isSafeLorebookRegex('\\w+_\\w+z'), false, '转义字符类双重复量词必须被拦截');
  assert.equal(isSafeLorebookRegex('(?<k>a+)\\k<k>'), false, '命名反向引用必须被拦截');
  assert.equal(isSafeLorebookRegex('苍穹(?:之城|古塔)', 'i'), true);
  assert.equal(isSafeLorebookRegex('星门第12扇区|古遗迹_12', 'i'), true);
  assert.equal(isSafeLorebookRegex('【心声：([^】]+)】', 'gm'), true);

  const entries = [
    {
      id: 'e-cycle-a',
      personaId: 'p1',
      title: '黑曜石议会',
      keywords: '黑曜石议会',
      content: '议会掌握着古星象仪，与沉眠海沟共生。',
      constant: false,
      enabled: true,
      recursive: true,
      position: 'before_char',
      depth: 4,
      priorityOrder: 10,
    },
    {
      id: 'e-cycle-b',
      personaId: 'p1',
      title: '沉眠海沟',
      keywords: '沉眠海沟',
      content: '海沟底部封印着黑曜石议会的初代契约。',
      constant: false,
      enabled: true,
      recursive: true,
      position: 'at_depth',
      depth: 2,
      priorityOrder: 20,
    },
    {
      id: 'e-redos',
      personaId: 'p1',
      title: '危险正则词条',
      keywords: '/(x+)+y/i, 灰烬信标',
      content: '灰烬信标在午夜亮起红光。',
      constant: false,
      enabled: true,
      recursive: false,
      position: 'after_char',
      depth: 4,
      priorityOrder: 30,
    },
    {
      id: 'e-low-prio',
      personaId: 'p1',
      title: '超预算低优词条',
      keywords: '黑曜石议会',
      content: '低优先级冗长背景设定'.repeat(40),
      constant: false,
      enabled: true,
      recursive: false,
      position: 'before_char',
      depth: 4,
      priorityOrder: 999,
    },
  ];

  const evalRes = evaluateLorebook({
    messages: [{ role: 'user', text: '请讲述黑曜石议会与灰烬信标的往事' }],
    entries,
    authorsNote: '保持冷峻克制的硬派奇幻笔触',
    authorsNoteDepth: 1,
    tokenBudget: 120,
  });

  assert.deepEqual(evalRes.matchedEntryIds, ['e-cycle-a', 'e-cycle-b', 'e-redos']);
  assert.deepEqual(evalRes.droppedByBudgetIds, ['e-low-prio']);
  assert.ok(evalRes.regexFallbackEntryIds.includes('e-redos'));
  assert.equal(evalRes.depthBlocks.length, 1);
  assert.equal(evalRes.depthBlocks[0].depth, 2);
  assert.equal(evalRes.authorsNoteBlock?.depth, 1);

  const renderedBubble = applyDisplayRegexRules('她轻声说：【心声：绝不能暴露密钥】你好。', [
    { id: 'r1', pattern: '【心声：([^】]+)】', replacement: '($1)', enabled: true },
  ]);
  assert.equal(renderedBubble, '她轻声说：(绝不能暴露密钥)你好。');

  // 2. Diff Hunk 逐块回退与并发漂移拒写校验
  const oldCode = ['const a = 1;', 'const b = 2;', 'const c = 3;', 'const d = 4;', 'const e = 5;', 'const f = 6;', 'const g = 7;'].join('\n');
  const newCode = ['const a = 10;', 'const b = 2;', 'const c = 3;', 'const d = 4;', 'const e = 5;', 'const f = 6;', 'const g = 70;'].join('\n');
  const hunks = computeDiffHunks(oldCode, newCode, 1);
  assert.equal(hunks.length, 2);

  // 仅回退第 2 块（g = 70 -> g = 7），保留第 1 块（a = 10）
  const rev2 = revertSingleDiffHunk({ currentText: newCode, hunk: hunks[1] });
  assert.equal(rev2.ok, true);
  if (rev2.ok) {
    assert.match(rev2.nextText, /const a = 10;/);
    assert.match(rev2.nextText, /const g = 7;/);
  }

  // 外部并发篡改同一行后必须返回 HUNK_CONTEXT_DRIFT
  const drifted = revertSingleDiffHunk({
    currentText: newCode.replace('const g = 70;', 'const g = 999;'),
    hunk: hunks[1],
  });
  assert.deepEqual(drifted, { ok: false, reason: 'HUNK_CONTEXT_DRIFT' });

  // 尾部换行无损往返 + 整文件清空删除防误插 + Git no-eol 反推
  const eolHunks = computeDiffHunks('const a = 1;\n', 'const a = 2;\n', 2);
  assert.equal(eolHunks.length, 1);
  assert.equal(eolHunks[0].contextAfter.length, 0, '尾部换行不应产生幽灵空上下文行');
  const eolReverted = revertSingleDiffHunk({ currentText: 'const a = 2;\n', hunk: eolHunks[0] });
  assert.deepEqual(eolReverted, { ok: true, nextText: 'const a = 1;\n' });

  const wipeHunks = computeDiffHunks('line1\nline2\n', '', 2);
  assert.equal(wipeHunks.length, 1);
  assert.deepEqual(revertSingleDiffHunk({ currentText: 'tampered\n', hunk: wipeHunks[0] }), {
    ok: false,
    reason: 'HUNK_CONTEXT_DRIFT',
  });
  assert.deepEqual(revertSingleDiffHunk({ currentText: '', hunk: wipeHunks[0] }), {
    ok: true,
    nextText: 'line1\nline2\n',
  });

  const baseNoEol = reconstructBaseFromGitPatch('const a = 2;\n', {
    kind: 'text',
    truncated: false,
    hunks: [
      {
        header: '@@ -1 +1 @@',
        oldStart: 1,
        oldCount: 1,
        newStart: 1,
        newCount: 1,
        lines: ['-const a = 1;', '\\ No newline at end of file', '+const a = 2;'],
      },
    ],
  });
  assert.equal(baseNoEol, 'const a = 1;');

  // 3. 多模同屏竞技场：并行流式 2 模型、择优采纳后下一轮上下文仅含赢家回复
  const f = await fixture(t, (res, body) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const mdl = body.model;
    if (mdl === 'model-alpha') {
      res.write(frame({ content: 'ALPHA_EXCLUSIVE_ANSWER' }));
      end(res);
      return;
    }
    if (mdl === 'model-beta') {
      res.write(frame({ content: 'BETA_WINNER_ANSWER' }));
      end(res);
      return;
    }
    res.write(frame({ content: 'FOLLOWUP_OK' }));
    end(res);
  });

  const created = await f.api('/api/sessions', post({ title: 'Arena Session', model: 'gpt-5.4' }));
  const sid = created.data.id;

  const startedTurnId = randomUUID();
  const started = await f.api(
    `/api/sessions/${sid}/arena`,
    post({
      clientTurnId: startedTurnId,
      text: '给出最佳架构方案',
      models: ['model-alpha', 'model-beta'],
    }),
  );
  assert.equal(started.status, 201);
  const groupId = started.data.arenaGroupId;

  // 跨表 clientTurnId 预留校验：已用于 Arena 的 clientTurnId 不可在普通回合或队列复用
  const reuseInQueue = await f.api(
    `/api/sessions/${sid}/queue`,
    post({ clientTurnId: startedTurnId, text: '重复 TurnId 入队', sendNow: false }),
  );
  assert.equal(reuseInQueue.status, 409);
  assert.equal(reuseInQueue.error.code, 'TURN_ID_RESERVED');

  const settled = await f.api(`/api/sessions/${sid}/arena/${groupId}/wait`, post({}));
  assert.equal(settled.status, 200);

  const reuseInTurn = await f.api(
    `/api/sessions/${sid}/turns`,
    post({ clientTurnId: startedTurnId, text: '重复 TurnId 普通回合', model: 'gpt-5.4' }),
  );
  assert.equal(reuseInTurn.status, 409);
  assert.equal(reuseInTurn.error.code, 'TURN_ID_RESERVED');
  const alphaCand = settled.data.candidates.find((c) => c.model === 'model-alpha');
  const betaCand = settled.data.candidates.find((c) => c.model === 'model-beta');
  assert.equal(alphaCand.text, 'ALPHA_EXCLUSIVE_ANSWER');
  assert.equal(betaCand.text, 'BETA_WINNER_ANSWER');

  // 先选 alpha，再改选 beta，核验 FTS5 索引不会残留淘汰候选词元
  const pickedAlpha = await f.api(
    `/api/sessions/${sid}/arena/${groupId}/select`,
    post({ winnerMessageId: alphaCand.assistantMessageId }),
  );
  assert.equal(pickedAlpha.status, 200);
  const ftsAlphaBefore = await f.api('/api/sessions/search?query=ALPHA_EXCLUSIVE_ANSWER');
  assert.equal(ftsAlphaBefore.data.length, 1);

  const picked = await f.api(
    `/api/sessions/${sid}/arena/${groupId}/select`,
    post({ winnerMessageId: betaCand.assistantMessageId }),
  );
  assert.equal(picked.status, 200);
  assert.equal(picked.data.winnerMessageId, betaCand.assistantMessageId);

  const ftsAlphaAfter = await f.api('/api/sessions/search?query=ALPHA_EXCLUSIVE_ANSWER');
  assert.equal(ftsAlphaAfter.data.length, 0, '改选赢家后旧赢家 FTS5 索引必须被清除');
  const ftsBetaAfter = await f.api('/api/sessions/search?query=BETA_WINNER_ANSWER');
  assert.equal(ftsBetaAfter.data.length, 1);

  // 发起下一轮普通追问，核验发往上游的 messages 中仅含 BETA_WINNER_ANSWER，绝不含 ALPHA_EXCLUSIVE_ANSWER
  const nextTurn = await f.api(
    `/api/sessions/${sid}/turns`,
    post({ clientTurnId: randomUUID(), text: '继续展开细化', model: 'gpt-5.4' }),
  );
  await waitRun(f.api, nextTurn.data.run.runId, 'completed');

  const lastUpstreamReq = f.up.requests.at(-1);
  const serializedMsgs = JSON.stringify(lastUpstreamReq.messages);
  assert.match(serializedMsgs, /BETA_WINNER_ANSWER/);
  assert.doesNotMatch(serializedMsgs, /ALPHA_EXCLUSIVE_ANSWER/);
});
