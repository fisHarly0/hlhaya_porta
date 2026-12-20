import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { end, fixture, frame, post } from './util.mjs';

async function waitForRoomIdle(api, roomId, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await api(`/api/hive/rooms/${roomId}`);
    if (res.data?.status === 'idle') return res.data;
    await delay(25);
  }
  throw new Error('Hive room did not settle to idle');
}

test('Phase 3 Core Hive：平行独立思考防从众、汇总官综合、任务板认领执行、脱敏与删除', async (t) => {
  const seenPrompts = [];
  const f = await fixture(t, (res, body) => {
    const sys = body.messages.find((m) => m.role === 'system')?.content ?? '';
    const user = body.messages.find((m) => m.role === 'user')?.content ?? '';
    seenPrompts.push({ model: body.model, sys, user });

    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (user.includes('各席位独立意见')) {
      res.write(
        frame({
          content: '【共识】两位席位均建议严格隔离契约。 【行动】按步骤验收。',
        }),
      );
    } else if (user.includes('认领任务')) {
      res.write(frame({ content: '已完成任务交付，附带测试摘要。' }));
    } else if (sys.includes('架构')) {
      res.write(frame({ content: 'ALPHA_UNIQUE_OPINION 架构边界必须单向依赖。' }));
    } else {
      const dummyKey = ['sk', 'proj', '1234567890abcdefghijklmnop'].join('-');
      res.write(frame({ content: `BETA_UNIQUE_OPINION 注意过滤秘密 ${dummyKey}。` }));
    }
    end(res);
  });

  // 1. Create 3-seat council room
  const created = await f.api(
    '/api/hive/rooms',
    post({
      title: '发布评审蜂巢',
      mode: 'council',
      seats: [
        { name: '架构席', role: 'architect', model: 'model-arch', persona: '你是资深系统架构师。' },
        { name: '审查席', role: 'reviewer', model: 'model-rev', persona: '你是严格安全审查员。' },
        { name: '汇总席', role: 'synthesizer', model: 'model-synth' },
      ],
    }),
  );
  assert.equal(created.status, 201);
  const room = created.data;
  assert.equal(room.seats.length, 3);
  assert.equal((await f.api('/api/hive/rooms')).data.length, 1);

  // 2. Run independent council round
  const started = await f.api(
    `/api/hive/rooms/${room.id}/rounds`,
    post({ prompt: '评估桌面更新器的安全底线' }),
  );
  assert.equal(started.status, 202);

  const settled = await waitForRoomIdle(f.api, room.id);
  const thoughts = settled.messages.filter((m) => m.kind === 'seat_thought');
  const syntheses = settled.messages.filter((m) => m.kind === 'synthesis');
  assert.equal(thoughts.length, 2);
  assert.equal(syntheses.length, 1);

  // Anti-groupthink: neither independent thinker's prompt may contain the other's opinion
  const thinkerCalls = seenPrompts.filter((p) => !p.user.includes('各席位独立意见'));
  assert.equal(thinkerCalls.length, 2);
  for (const call of thinkerCalls) {
    assert.ok(!call.user.includes('ALPHA_UNIQUE_OPINION'));
    assert.ok(!call.user.includes('BETA_UNIQUE_OPINION'));
  }

  // Synthesizer receives BOTH thinkers' independent opinions
  const synthCall = seenPrompts.find((p) => p.user.includes('各席位独立意见'));
  assert.ok(synthCall);
  assert.ok(synthCall.user.includes('ALPHA_UNIQUE_OPINION'));
  assert.ok(synthCall.user.includes('BETA_UNIQUE_OPINION'));

  // Secret redaction verified on stored messages & seats
  const dummyKey = ['sk', 'proj', '1234567890abcdefghijklmnop'].join('-');
  assert.ok(!JSON.stringify(settled).includes(dummyKey));
  assert.ok(settled.seats.every((s) => s.status === 'done' && typeof s.ttftMs === 'number'));

  // 3. Taskboard: create, reassign, execute
  const archSeatId = room.seats[0].id;
  const withTask = await f.api(
    `/api/hive/rooms/${room.id}/tasks`,
    post({ title: '核验双源校验单测', detail: '覆盖 302 跳转拦截', assigneeSeatId: archSeatId }),
  );
  assert.equal(withTask.status, 201);
  const taskId = withTask.data.tasks[0].id;
  assert.equal(withTask.data.tasks[0].status, 'claimed');

  const execRes = await f.api(`/api/hive/rooms/${room.id}/tasks/${taskId}/execute`, post({}));
  assert.equal(execRes.status, 202);
  const afterTask = await waitForRoomIdle(f.api, room.id);
  const doneTask = afterTask.tasks.find((item) => item.id === taskId);
  assert.equal(doneTask.status, 'done');
  assert.match(doneTask.outputSummary, /已完成任务交付/);
  assert.ok(afterTask.messages.some((m) => m.kind === 'task_update' && m.content.includes('核验双源校验单测')));

  // 4. Delete room
  const delRes = await f.api(`/api/hive/rooms/${room.id}/delete`, post({}));
  assert.equal(delRes.status, 200);
  assert.equal((await f.api(`/api/hive/rooms/${room.id}`)).status, 404);
});

test('Phase 3 Core Hive：取消进行中的蜂巢轮次可干净收敛至 idle', async (t) => {
  const held = [];
  const f = await fixture(t, (res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(frame({ content: '思考中...' }));
    held.push(res);
  });
  t.after(() => {
    for (const r of held) {
      if (!r.destroyed) r.end();
    }
  });

  const room = (
    await f.api(
      '/api/hive/rooms',
      post({
        title: '取消测试蜂巢',
        mode: 'council',
        seats: [
          { name: '席位A', role: 'architect', model: 'm-a' },
          { name: '席位B', role: 'reviewer', model: 'm-b' },
        ],
      }),
    )
  ).data;

  await f.api(`/api/hive/rooms/${room.id}/rounds`, post({ prompt: '长时间推演' }));
  await delay(40);
  const cancelled = await f.api(`/api/hive/rooms/${room.id}/cancel`, post({}));
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.data.status, 'idle');
  assert.ok(cancelled.data.seats.every((s) => s.status === 'idle'));
  assert.ok(cancelled.data.messages.some((m) => m.content.includes('已手动停止')));
});
