import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { deriveApprovalConfirmCode, Store } from '@hlhaya-porta/core';
import { applyChangesetAtomically, CapabilityBus } from '@hlhaya-porta/capability-bus';
import { fixture, folder, remove, post, frame, end, until, waitRun } from './util.mjs';

const send = (res, content) => {
  res.writeHead(200);
  res.write(frame({ content }));
  end(res);
};

function toolBatch(res, list) {
  res.writeHead(200);
  for (let index = 0; index < list.length; index++) {
    const { id, name, args } = list[index];
    res.write(frame({ tool_calls: [{ id, index, function: { name, arguments: JSON.stringify(args) } }] }));
  }
  res.end(
    'data: ' +
      JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) +
      '\n\ndata: [DONE]\n\n',
  );
}

const input = (text, extra = {}) => ({ clientTurnId: randomUUID(), text, ...extra });

function readShaFromToolMsg(toolMsg) {
  const parsed = JSON.parse(toolMsg.content);
  if (typeof parsed.sha256 === 'string') return parsed.sha256;
  const m = /sha256=([a-f0-9]{64})/.exec(String(parsed.summary ?? ''));
  assert.ok(m, `missing sha256 in summary: ${parsed.summary}`);
  return m[1];
}

test('默认上限 32 步支持 10 步连续只读链，显式 maxSteps: 3 触发 STEP_LIMIT', async (t) => {
  const root = await folder();
  t.after(() => remove(root));
  await fs.writeFile(path.join(root, 'target.txt'), 'line1\nline2\n', 'utf8');

  let mode = 'ten-steps';
  const { api, up } = await fixture(
    t,
    (res, _, n) => {
      if (mode === 'ten-steps') {
        if (n <= 10) return toolBatch(res, [{ id: `c-${n}`, name: 'find_files', args: { query: 'target' } }]);
        return send(res, 'done-10-steps');
      }
      // limit-3 模式：每次都继续发起工具调用直至步数上限
      return toolBatch(res, [{ id: `lim-${n}`, name: 'find_files', args: { query: 'target' } }]);
    },
    { trustedRoots: [root] },
  );

  const s = (await api('/api/sessions', post({ workspacePath: root }))).data;
  const base = '/api/sessions/' + s.id;
  const run1 = (await api(base + '/turns', post(input('十步链测试')))).data.run;
  await waitRun(api, run1.runId, 'completed');
  assert.equal(up.requests.length, 11, '应连续执行 10 次工具并第 11 次收尾输出');

  mode = 'limit-3';
  const run2 = (await api(base + '/turns', post(input('步数限制测试', { maxSteps: 3 })))).data.run;
  await waitRun(api, run2.runId, 'interrupted');
  const detail = (await api('/api/runs/' + run2.runId)).data;
  assert.equal(detail.errorCode, 'STEP_LIMIT');
});

test('只读工具并发批处理保持 toolCallId 原序且支持报错自纠恢复', async (t) => {
  const root = await folder();
  t.after(() => remove(root));
  await fs.writeFile(path.join(root, 'a.ts'), 'export const val = 100;\n', 'utf8');
  await fs.writeFile(path.join(root, 'b.ts'), 'export const val = 200;\n', 'utf8');

  let hashA = '';
  const { api, up } = await fixture(
    t,
    (res, body, n) => {
      if (n === 1) {
        return toolBatch(res, [
          { id: 'r-1', name: 'read_file', args: { file: 'a.ts' } },
          { id: 'r-2', name: 'find_files', args: { query: '.ts' } },
          { id: 'r-3', name: 'read_file', args: { file: 'b.ts' } },
          { id: 'r-4', name: 'grep_search', args: { pattern: 'val = ' } },
        ]);
      }
      if (n === 2) {
        const toolMsgs = body.messages.filter((m) => m.role === 'tool').slice(-4);
        assert.deepEqual(
          toolMsgs.map((m) => m.tool_call_id),
          ['r-1', 'r-2', 'r-3', 'r-4'],
          '并发只读工具返回顺序必须与原始 tool_call_id 严格一致',
        );
        hashA = readShaFromToolMsg(toolMsgs[0]);
        // 故意先传一个目标不存在的 edit_file 触发自纠，以及一个 Zod 缺字段调用
        return toolBatch(res, [
          {
            id: 'bad-edit',
            name: 'edit_file',
            args: {
              file: 'a.ts',
              expectedHash: hashA,
              edits: [{ target: 'export const val = 999;', replacement: 'export const val = 101;' }],
            },
          },
          { id: 'bad-zod', name: 'grep_search', args: { invalidField: true } },
        ]);
      }
      if (n === 3) {
        const errs = body.messages.filter((m) => m.role === 'tool').slice(-2);
        const editErr = JSON.parse(errs[0].content);
        const zodErr = JSON.parse(errs[1].content);
        assert.equal(editErr.isError, true);
        assert.match(editErr.nextActionHint, /read_file/);
        assert.equal(zodErr.isError, true);
        assert.match(zodErr.summary, /Schema/);
        // 模型根据纠错提示立即使用准确原文修复，并检验 读 -> 写 -> 读 混编栅栏与原序回传
        return toolBatch(res, [
          { id: 'pre-read', name: 'read_file', args: { file: 'b.ts' } },
          {
            id: 'good-edit',
            name: 'edit_file',
            args: {
              file: 'a.ts',
              expectedHash: hashA,
              edits: [{ target: 'export const val = 100;', replacement: 'export const val = 101;' }],
            },
          },
          { id: 'post-read', name: 'read_file', args: { file: 'a.ts' } },
        ]);
      }
      if (n === 4) {
        const tail = body.messages.filter((m) => m.role === 'tool').slice(-3);
        assert.deepEqual(
          tail.map((m) => m.tool_call_id),
          ['pre-read', 'good-edit', 'post-read'],
        );
        assert.match(JSON.parse(tail[2].content).content, /val = 101/, '写栅栏后的后读应看到最新已写入内容');
      }
      return send(res, 'recovered');
    },
    { trustedRoots: [root] },
  );

  const s = (await api('/api/sessions', post({ workspacePath: root }))).data;
  const run = (await api('/api/sessions/' + s.id + '/turns', post(input('并发只读与自纠')))).data.run;
  const approval = await until(async () => (await api('/api/sessions/' + s.id)).data.pendingApprovals[0]);
  await api('/api/approvals/' + approval.id + '/decision', post({ approve: true }));
  await waitRun(api, run.runId, 'completed');

  assert.equal(await fs.readFile(path.join(root, 'a.ts'), 'utf8'), 'export const val = 101;\n');
  assert.equal(up.requests.length, 4);
});

test('同一失败调用连续重复第 3 次附带升级提示、第 5 次触发 TOOL_LOOP_STALLED 熔断', async (t) => {
  const root = await folder();
  t.after(() => remove(root));

  const hintsAtStep = [];
  const { api } = await fixture(
    t,
    (res, body, n) => {
      if (n > 1) {
        const lastTool = body.messages.filter((m) => m.role === 'tool').at(-1);
        if (lastTool) hintsAtStep.push(JSON.parse(lastTool.content).nextActionHint);
      }
      return toolBatch(res, [{ id: `loop-${n}`, name: 'read_file', args: { file: 'missing.ts' } }]);
    },
    { trustedRoots: [root] },
  );

  const s = (await api('/api/sessions', post({ workspacePath: root }))).data;
  const run = (await api('/api/sessions/' + s.id + '/turns', post(input('防死循环熔断')))).data.run;
  await waitRun(api, run.runId, 'interrupted');

  const detail = (await api('/api/runs/' + run.runId)).data;
  assert.equal(detail.errorCode, 'TOOL_LOOP_STALLED');
  assert.ok(hintsAtStep.length >= 3);
  assert.match(hintsAtStep[2], /防死循环提示/);
});

test('delete_file 审批落盘后通过 /undoFile 字节级还原，propose_command 携带风险提示与确认码并返回 stdout', async (t) => {
  const root = await folder();
  t.after(() => remove(root));
  const original = 'delete-and-restore = "exact"\n';
  await fs.writeFile(path.join(root, 'victim.txt'), original, 'utf8');

  let readHash = '';
  const { api, up } = await fixture(
    t,
    (res, body, n) => {
      if (n === 1) return toolBatch(res, [{ id: 'rd-1', name: 'read_file', args: { file: 'victim.txt' } }]);
      if (n === 2) {
        const toolMsg = body.messages.filter((m) => m.role === 'tool').at(-1);
        readHash = readShaFromToolMsg(toolMsg);
        return toolBatch(res, [{ id: 'del-1', name: 'delete_file', args: { file: 'victim.txt', expectedHash: readHash } }]);
      }
      if (n === 3) {
        const cmdText =
          process.platform === 'win32'
            ? `& '${process.execPath}' -e "console.log('CMD_OK')"; Write-Output 'rm -rf /tmp/fake'`
            : `'${process.execPath}' -e "console.log('CMD_OK')" && echo 'rm -rf /tmp/fake'`;
        return toolBatch(res, [
          {
            id: 'cmd-1',
            name: 'propose_command',
            args: {
              command: cmdText,
              reason: '演示临时命令风险标注',
            },
          },
        ]);
      }
      const cmdTool = body.messages.filter((m) => m.role === 'tool').at(-1);
      return send(res, 'STDOUT:' + JSON.parse(cmdTool.content).content.trim());
    },
    { trustedRoots: [root] },
  );

  const s = (await api('/api/sessions', post({ workspacePath: root }))).data;
  const base = '/api/sessions/' + s.id;
  const run = (await api(base + '/turns', post(input('删文件与临时命令')))).data.run;

  const delApproval = await until(async () => (await api(base)).data.pendingApprovals[0]);
  assert.equal(delApproval.title, '删除文件提案');
  assert.equal(delApproval.payload.deleted, true);
  assert.equal(deriveApprovalConfirmCode(delApproval).length, 6);
  await api('/api/approvals/' + delApproval.id + '/decision', post({ approve: true }));

  const cmdApproval = await until(async () =>
    (await api(base)).data.pendingApprovals.find((a) => a.id !== delApproval.id),
  );
  assert.equal(cmdApproval.title, '执行临时命令');
  assert.equal(cmdApproval.payload.adHoc, true);
  assert.equal(Array.isArray(cmdApproval.payload.riskHints), true);
  assert.equal(cmdApproval.payload.riskHints.includes('递归删除'), true);
  assert.equal(deriveApprovalConfirmCode(cmdApproval).length, 6);
  await api('/api/approvals/' + cmdApproval.id + '/decision', post({ approve: true }));

  await waitRun(api, run.runId, 'completed');
  await assert.rejects(fs.access(path.join(root, 'victim.txt')));

  // 通过 /api/workspaces/:id/undoFile 撤回删除
  const history = (await api(`/api/workspaces/${s.workspaceId}/fileChanges`, post({ relativePath: 'victim.txt' }))).data;
  assert.ok(history.length >= 1);
  const undoRes = await api(
    `/api/workspaces/${s.workspaceId}/undoFile`,
    post({ relativePath: 'victim.txt', changeId: history[0].id, operationId: randomUUID() }),
  );
  assert.equal(undoRes.status, 200);
  assert.equal(await fs.readFile(path.join(root, 'victim.txt'), 'utf8'), original);

  assert.match(up.requests.at(-1).messages.filter((m) => m.role === 'tool').at(-1).content, /CMD_OK/);
});

test('changeset 中途失败回滚后 FileLedger phase 归位 unapplied，重启 Store 后审批保持 failed 不误翻为 applied', async (t) => {
  const dir = await folder();
  const root = await folder();
  const dbFile = path.join(dir, 'data.sqlite');
  let db = new Store(dbFile);
  t.after(async () => {
    db.close();
    await remove(dir);
    await remove(root);
  });

  await fs.writeFile(path.join(root, 'a.txt'), 'orig-a\n', 'utf8');
  await fs.writeFile(path.join(root, 'b.txt'), 'orig-b\n', 'utf8');
  const bus = await CapabilityBus.open(root, path.join(dir, 'blobs'));
  const shaA = (await bus.workspace.readText('a.txt')).sha256;
  const shaB = (await bus.workspace.readText('b.txt')).sha256;

  const s = db.create('cs-rollback', 'fixture');
  const r = db.accept(s.id, input('rollback check')).run;
  const { proposal } = await bus.execute(
    'propose_changeset',
    {
      summary: '验证变更集回滚账本一致',
      edits: [
        { file: 'a.txt', expectedHash: shaA, replacement: 'mod-a\n' },
        { file: 'b.txt', expectedHash: shaB, replacement: 'mod-b\n' },
      ],
    },
    r.assistantMessageId,
    new Set(),
    new AbortController().signal,
  );
  const approval = db.workflow.propose(r, 'cs-call-1', proposal);
  db.workflow.decide(approval.id, true);

  await assert.rejects(
    applyChangesetAtomically(
      bus.workspace,
      proposal,
      new AbortController().signal,
      async (idx, fp, write) => {
        if (idx === 1) throw new Error('SECOND_FILE_FAILED');
        await db.files.mutate(
          bus,
          fp.file,
          `${approval.id}:${idx}`,
          {
            actor: 'agent-proposal',
            approvalId: approval.id,
            messageId: r.assistantMessageId,
            runId: r.runId,
            sessionId: r.sessionId,
          },
          [fp.snapshot, fp.replacement],
          write,
        );
      },
      (idx) => db.files.markRolledBack(bus, `${approval.id}:${idx}`),
    ),
    { message: 'SECOND_FILE_FAILED' },
  );
  db.workflow.settle(approval.id, 'failed');

  assert.equal(await fs.readFile(path.join(root, 'a.txt'), 'utf8'), 'orig-a\n');
  assert.equal(await fs.readFile(path.join(root, 'b.txt'), 'utf8'), 'orig-b\n');
  const appliedRows = db.rawDb().prepare("SELECT count(*) AS n FROM file_changes WHERE phase='applied'").get().n;
  assert.equal(Number(appliedRows), 0, '回滚后不得残留 phase=applied 幽灵账本行');

  db.close();
  db = new Store(dbFile);
  assert.equal(
    db.workflow.approval(approval.id).status,
    'failed',
    '重启后已回滚失败的审批单不得从 failed 误翻为 applied',
  );
});
