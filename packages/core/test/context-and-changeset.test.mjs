import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fixture, folder, frame, post, remove, until, waitRun } from './util.mjs';

const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

async function initGitRepo(root) {
  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(
    path.join(root, 'src/math.ts'),
    [
      'export interface ScoreRule {',
      '  weight: number;',
      '}',
      '',
      'export function computeScore(base: number, rule: ScoreRule): number {',
      '  return base * rule.weight;',
      '}',
      '',
    ].join('\n'),
  );
  await writeFile(path.join(root, 'src/format.ts'), 'export const prefix = "v1";\n');
  await writeFile(path.join(root, 'README.md'), '# Context Engine\n\n## Architecture\nDetails.\n');
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, stdio: 'pipe', windowsHide: true });
  git('init', '-b', 'main');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  git('add', '.');
  git('commit', '-m', 'init');
}

test('017 符号与受控 Git 脱敏速引、指令模板、三文件原子变更集全有或全无落盘及节点 Rewind 安全撤回', { timeout: 120000 }, async (t) => {
  const wsRoot = await folder();
  await initGitRepo(wsRoot);

  // 制造未暂存改动（含合成敏感串）与受保护的 .env 文件，验证 @git:unstaged 脱敏与排除 .env
  const syntheticSecret = ['sk', 'proj', 'unstagedsecret9876543210abcdef'].join('-');
  await writeFile(
    path.join(wsRoot, 'src/format.ts'),
    `export const prefix = "v1-dirty-${syntheticSecret}";\n`,
  );
  await writeFile(path.join(wsRoot, '.env'), 'PRIVATE_ENV_TOKEN=should_never_leak\n');

  let nextChangesetEdits = null;
  const upstreamBodies = [];

  const f = await fixture(
    t,
    (res, body) => {
      upstreamBodies.push(body);
      const last = body.messages.at(-1);
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (last.role !== 'tool' && String(last.content).startsWith('APPLY_CHANGESET')) {
        res.end(
          frame({
            tool_calls: [
              {
                index: 0,
                id: 'call_cs_' + upstreamBodies.length,
                function: {
                  name: 'propose_changeset',
                  arguments: JSON.stringify({
                    summary: '三文件原子重构',
                    edits: nextChangesetEdits,
                  }),
                },
              },
            ],
          }).replace('}}\n\n', '},"finish_reason":"tool_calls"}\n\n') +
            'data: ' +
            JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) +
            '\n\ndata: [DONE]\n\n',
        );
        return;
      }
      res.write(frame({ content: 'DONE:' + upstreamBodies.length }));
      res.end('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n');
    },
    { trustedRoots: [wsRoot] },
  );
  t.after(() => remove(wsRoot));

  const wsList = (await f.api('/api/workspaces')).data;
  assert.equal(wsList.length, 1);
  const wsId = wsList[0].workspaceId;

  // 1. 检索文件与符号精确行号/哈希
  const syms = (await f.api(`/api/workspaces/${wsId}/searchSymbols`, post({ query: 'computeScore' }))).data;
  assert.equal(syms.length, 1);
  assert.equal(syms[0].relativePath, 'src/math.ts');
  assert.equal(syms[0].startLine, 5);
  assert.equal(syms[0].endLine, 8);
  const mathOriginal = await readFile(path.join(wsRoot, 'src/math.ts'), 'utf8');
  assert.equal(syms[0].sha256, sha256(mathOriginal));

  // 2. 指令模板读写
  const initialTpls = (await f.api('/api/templates')).data;
  assert.ok(initialTpls.length >= 4);
  const savedTpls = (
    await f.api(
      '/api/templates',
      post({
        items: [
          ...initialTpls,
          { id: 'tpl-custom', slug: 'checkall', title: '全链路核查', description: '自定义', body: '核查所有边界' },
        ],
      }),
    )
  ).data;
  assert.ok(savedTpls.some((x) => x.slug === 'checkall'));

  // 3. 发送带符号选区 + @git:unstaged 的第一轮，验证 .env 未泄露且敏感 token 已脱敏
  const session = (await f.api('/api/sessions', post({ title: '017 上下文与变更集', workspacePath: wsRoot }))).data;
  const r1 = (
    await f.api(
      `/api/sessions/${session.id}/turns`,
      post({
        clientTurnId: randomUUID(),
        text: '审查符号与未暂存改动',
        selections: [
          {
            workspaceId: wsId,
            relativePath: syms[0].relativePath,
            startLine: syms[0].startLine,
            endLine: syms[0].endLine,
            sha256: syms[0].sha256,
          },
        ],
        gitContexts: ['unstaged'],
      }),
    )
  ).data.run;
  await waitRun(f.api, r1.runId, 'completed');
  const firstSentText = upstreamBodies[0].messages[0].content;
  assert.match(firstSentText, /computeScore\(base: number/);
  assert.match(firstSentText, /@git:unstaged/);
  assert.ok(!firstSentText.includes('unstagedsecret9876543210abcdef'), 'Git Diff 中的密钥必须脱敏');
  assert.ok(!firstSentText.includes('should_never_leak'), '.env 敏感文件绝不得进入 Git 上下文');

  // 将 format.ts 恢复干净 v1 以便测试 3 文件原子变更集
  const formatV1 = 'export const prefix = "v1";\n';
  await writeFile(path.join(wsRoot, 'src/format.ts'), formatV1);

  // 4. 原子变更集反例：第 2 个文件在批准前发生外部修改 -> 整批零写入拒绝！
  nextChangesetEdits = [
    { file: 'src/math.ts', replacement: mathOriginal + '// v2\n', expectedHash: sha256(mathOriginal) },
    { file: 'src/format.ts', replacement: 'export const prefix = "v2";\n', expectedHash: sha256(formatV1) },
    { file: 'src/extra.ts', replacement: 'export const extra = 1;\n', expectedHash: null },
  ];
  const rConflict = (
    await f.api(`/api/sessions/${session.id}/turns`, post({ clientTurnId: randomUUID(), text: 'APPLY_CHANGESET_1' }))
  ).data.run;
  const pendingConflict = await until(async () => {
    const d = (await f.api(`/api/sessions/${session.id}`)).data;
    return d.pendingApprovals?.[0];
  });
  assert.equal(pendingConflict.kind, 'changeset');
  assert.equal(pendingConflict.fileSnapshots.length, 3);

  // 外部篡改第 2 个文件 src/format.ts
  await writeFile(path.join(wsRoot, 'src/format.ts'), 'export const prefix = "external-tamper";\n');
  await f.api(`/api/approvals/${pendingConflict.id}/decision`, post({ approve: true }));
  await waitRun(f.api, rConflict.runId, 'completed');

  // 验证第 1 个文件 src/math.ts 保持原字节未写入，第 3 个新建文件 src/extra.ts 未创建！
  assert.equal(await readFile(path.join(wsRoot, 'src/math.ts'), 'utf8'), mathOriginal, '任一文件前像冲突时第1个文件不得落盘');
  await assert.rejects(access(path.join(wsRoot, 'src/extra.ts')), '任一文件前像冲突时新建文件不得残留');

  // 5. 恢复 src/format.ts 后重新提交并批准 3 文件原子变更集 -> 3 文件一次性成功落盘
  await writeFile(path.join(wsRoot, 'src/format.ts'), formatV1);
  const mathV2 = mathOriginal + '// v2-atomic\n';
  const formatV2 = 'export const prefix = "v2-atomic";\n';
  const extraV2 = 'export const extra = 42;\n';
  nextChangesetEdits = [
    { file: 'src/math.ts', replacement: mathV2, expectedHash: sha256(mathOriginal) },
    { file: 'src/format.ts', replacement: formatV2, expectedHash: sha256(formatV1) },
    { file: 'src/extra.ts', replacement: extraV2, expectedHash: null },
  ];
  const rSuccess = (
    await f.api(`/api/sessions/${session.id}/turns`, post({ clientTurnId: randomUUID(), text: 'APPLY_CHANGESET_2' }))
  ).data.run;
  const pendingOk = await until(async () => {
    const d = (await f.api(`/api/sessions/${session.id}`)).data;
    return d.pendingApprovals?.find((a) => a.status === 'pending');
  });
  await f.api(`/api/approvals/${pendingOk.id}/decision`, post({ approve: true }));
  await waitRun(f.api, rSuccess.runId, 'completed');

  assert.equal(await readFile(path.join(wsRoot, 'src/math.ts'), 'utf8'), mathV2);
  assert.equal(await readFile(path.join(wsRoot, 'src/format.ts'), 'utf8'), formatV2);
  assert.equal(await readFile(path.join(wsRoot, 'src/extra.ts'), 'utf8'), extraV2);

  // 6. Checkpoint Rewind 预览、外部手改冲突保护与一键回溯撤回全部 3 个文件
  const detail = (await f.api(`/api/sessions/${session.id}`)).data;
  const msg2 = detail.messages.find((m) => m.ordinal === 2);

  const previewClean = (await f.api(`/api/sessions/${session.id}/rewind?fromMessageId=${msg2.id}`)).data;
  assert.equal(previewClean.canRevertFiles, true);
  assert.equal(previewClean.items.length, 3);

  // 模拟用户在变更集之后手动编辑 src/extra.ts -> Rewind 冲突保护拒绝强覆
  await writeFile(path.join(wsRoot, 'src/extra.ts'), 'export const extra = 999;\n');
  const previewDirty = (await f.api(`/api/sessions/${session.id}/rewind?fromMessageId=${msg2.id}`)).data;
  assert.equal(previewDirty.canRevertFiles, false);
  const rejectedRewind = await f.api(
    `/api/sessions/${session.id}/rewind`,
    post({ fromMessageId: msg2.id, revertFiles: true, operationId: randomUUID() }),
  );
  assert.equal(rejectedRewind.status, 409);
  assert.equal(rejectedRewind.error.code, 'PREIMAGE_CONFLICT');

  // 恢复后执行 Rewind 并撤回文件 -> 三个文件精准还原至 msg #2 时间点（extra.ts 被移除）
  await writeFile(path.join(wsRoot, 'src/extra.ts'), extraV2);
  const rewound = await f.api(
    `/api/sessions/${session.id}/rewind`,
    post({ fromMessageId: msg2.id, revertFiles: true, operationId: randomUUID() }),
  );
  assert.equal(rewound.status, 201);
  assert.equal(rewound.data.revertedChanges.length, 3);
  assert.equal(rewound.data.forkedSession.parentSessionId, session.id);
  assert.equal(rewound.data.forkedSession.messages.length, 2);

  assert.equal(await readFile(path.join(wsRoot, 'src/math.ts'), 'utf8'), mathOriginal);
  assert.equal(await readFile(path.join(wsRoot, 'src/format.ts'), 'utf8'), formatV1);
  await assert.rejects(access(path.join(wsRoot, 'src/extra.ts')), 'Rewind 后此前新建的受控文件应被安全撤回删除');
});
