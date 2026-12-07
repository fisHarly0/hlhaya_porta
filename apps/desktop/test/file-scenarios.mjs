import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { git, rel, original, manual, approved, invalid, fileBytes, sha } from './file-fixture.mjs';
import { panelDriver } from './file-panel-driver.mjs';
export async function exerciseFiles(page, win, dir, faults) {
  const { js, wait, click, input, text, send } = page;
  const roots = await js('window.porta.listWorkspaces()');
  const a = roots.find((root) => root.rootPath === path.join(dir, 'repo'));
  const b = roots.find((root) => root.rootPath === path.join(dir, 'second-worktree'));
  assert.ok(a && b && a.workspaceId !== b.workspaceId);
  const panel = panelDriver(page, win, a.workspaceId, rel);
  const {
    hit,
    has,
    call,
    ledger,
    read,
    until,
    draft,
    ctrlS,
    discard,
    highlighted,
    verifyTab,
    action,
    editorCss,
    editorValueExpr,
    selector,
  } = panel;
  const file = path.join(a.rootPath, rel);
  const disk = () => fs.readFile(file);
  const expectBytes = async (value) => {
    const expected = fileBytes(value);
    await until(async () => (await disk()).equals(expected), '精确落盘 ' + sha(expected));
  };
  const logs = {
    workspaces: [a.workspaceId, b.workspaceId],
    rel,
    hashes: {
      baseline: sha(fileBytes(original)),
      manual: sha(fileBytes(manual)),
      approved: sha(fileBytes(approved)),
    },
  };
  await click('中转路由');
  await input('input[type=password]', 'files-fixture');
  await click('加密写入');
  await text('凭据已加密保存');
  await click('对话与谱系');
  await input('select[aria-label="新会话工作区"]', a.rootPath);
  await click('新建');
  await wait('document.querySelector(".chat-header-title")?.innerText==="新会话 #1"');
  const sid = (await js('window.porta.sessions()')).find((s) => s.workspacePath === a.rootPath).id;
  const detail = () => js('window.porta.sessionDetail(' + JSON.stringify(sid) + ')');
  const latestApproval = async () => {
    let p;
    await until(async () => {
      p = (await detail()).pendingApprovals.find((a) => a.status === 'pending');
      return p;
    }, '等待审批卡');
    return p;
  };
  await send('FIND_HEADER');
  await hit('[data-file-location="' + rel + '"][data-line="4"]');
  await verifyTab();
  await wait('Boolean(document.querySelector(\'button[data-line="4"]\'))');
  const raw = await read();
  assert.equal(raw.sha256, logs.hashes.baseline);
  assert.ok(raw.encoding.hasUtf8Bom);
  assert.equal(raw.encoding.lineEnding, 'crlf');
  await wait(
    'document.querySelector(\'.wd-code-lines button[data-line="4"]\')?.getAttribute("aria-pressed")==="true"',
  );
  assert.equal(raw.encoding.byteLength, (await disk()).length);
  assert.equal(raw.text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n'), original);
  await highlighted(3, 4);
  const chip = await js('document.querySelector("[data-selection]").textContent');
  assert.ok(chip.includes(rel) && chip.includes('3') && chip.includes('4'));
  assert.ok(chip.includes(logs.hashes.baseline.slice(0, 8)));
  await send('QUOTE_SELECTION_PASS');
  await text('SELECTION_RECEIVED');

  await draft(manual);
  let release;
  let blocked = false;
  faults.pauseDirectory = () =>
    new Promise((resolve) => {
      release = resolve;
      blocked = true;
    });
  await hit('[role="treeitem"][data-path="many"]');
  await until(() => blocked, '首次目录加载已在主进程暂停');
  await input('#wd-workspace-select', b.workspaceId);
  release();
  await hit('[role="treeitem"][data-path="src"]');
  await hit('[role="treeitem"][data-path="' + rel + '"]');
  await verifyTab(b.workspaceId);
  await text('SECOND_WORKTREE');
  assert.equal(await has('[data-path="many/000.txt"]'), false);
  await draft(original.replace('DO_NOT_SEND_AFTER_241', 'B_UNSAVED'));
  await input('#wd-workspace-select', a.workspaceId);
  const tab = '[role="tab"][data-workspace="' + a.workspaceId + '"][data-path="' + rel + '"]';
  await hit(tab);
  await wait(editorValueExpr(editorCss) + '.includes("Authorization: auth")');
  assert.equal(await js(editorValueExpr(editorCss) + '.includes("B_UNSAVED")'), false);
  assert.ok((await disk()).equals(fileBytes(original)));
  await input('#wd-workspace-select', b.workspaceId);
  await wait(editorValueExpr(editorCss) + '.includes("B_UNSAVED")');
  await hit('button[aria-label="关闭 relay.ts"]');
  await click('继续编辑');
  assert.ok(await js(editorValueExpr(editorCss) + '.includes("B_UNSAVED")'));
  await hit('button[aria-label="关闭 relay.ts"]');
  await click('放弃草稿并关闭');
  assert.equal(
    await has('[role="tab"][data-workspace="' + b.workspaceId + '"][data-path="' + rel + '"]'),
    false,
  );
  await input('#wd-workspace-select', a.workspaceId);
  await hit(tab);
  if (!(await has('[role="treeitem"][data-path="many/000.txt"]')))
    await hit('[role="treeitem"][data-path="many"]');
  const more = 'button[data-directory-more="many"]';
  await hit(more);
  const dirItems = '[role="treeitem"][data-path^="many/"]';
  await until(async () => {
    if (await has(more)) await hit(more);
    return (await js('document.querySelectorAll(' + JSON.stringify(dirItems) + ').length')) === 135;
  }, '目录分页完整');
  const names = await js(
    '[...document.querySelectorAll(' + JSON.stringify(dirItems) + ')].map(e=>e.dataset.path)',
  );
  assert.equal(new Set(names).size, 135);
  const restrictions = {
    'mixed.txt': '只读',
    'binary.bin': 'BINARY_FILE',
    'large.txt': 'FILE_TOO_LARGE',
    'unsupported.txt': 'UNSUPPORTED_ENCODING',
  };
  for (const [sample, hint] of Object.entries(restrictions)) {
    await hit('[role="treeitem"][data-path="' + sample + '"]');
    await wait('document.querySelector(".wd-document-scroll")?.dataset.path===' + JSON.stringify(sample));
    await wait(
      'document.querySelector(".wd-document-scroll")?.textContent.includes(' + JSON.stringify(hint) + ')',
    );
    assert.equal(
      await js(
        '[...document.querySelectorAll("button")].some(b=>b.innerText.trim()==="保存手改"&&!b.disabled)',
      ),
      false,
    );
    if (sample === 'mixed.txt') assert.ok((await read(sample)).readonlyReason);
    else await assert.rejects(read(sample));
  }
  await hit('[role="treeitem"][data-path="neighbor.txt"]');
  await wait('document.querySelector(\'[data-worktree-patch="staged"]\')?.textContent.includes("+staged")');
  await wait(
    'document.querySelector(\'[data-worktree-patch="unstaged"]\')?.textContent.includes("+neighbor dirty")',
  );
  await hit(tab);
  await send('OLD_PROPOSAL');
  const stale = await latestApproval();
  await wait(
    'Boolean(document.querySelector("[data-draft-conflict]")&&document.querySelector("[data-proposal-conflict]"))',
  );
  await click('保存手改');
  await expectBytes(manual);
  // 文件替换先于 SQLite 收据提交。等正式桥查到收据后再验哈希。
  const waitReceipt = (predicate) => until(async () => (await ledger()).some(predicate), '文件变更收据');
  await waitReceipt(c => c.actor === 'manual-save');
  let history = await ledger();
  const saved = history.find((c) => c.actor === 'manual-save');
  assert.equal(saved.beforeSha256, logs.hashes.baseline);
  assert.equal(saved.afterSha256, logs.hashes.manual);
  const replay = await call('saveText', {
    relativePath: rel,
    text: manual,
    expectedSha256: saved.beforeSha256,
    operationId: saved.operationId,
  });
  assert.equal(replay.id, saved.id);
  assert.equal((await ledger()).filter((c) => c.actor === 'manual-save').length, 1);
  await click('批准执行');
  await text('RESULT_OLD_PROPOSAL');
  await expectBytes(manual);
  assert.equal((await js('window.porta.getApproval(' + JSON.stringify(stale.id) + ')')).status, 'failed');
  await send('NEW_PROPOSAL');
  const fresh = await latestApproval();
  await draft(invalid);
  await click('批准执行');
  await text('RESULT_NEW_PROPOSAL');
  try {
    await expectBytes(approved);
  } catch (error) {
    const approval = await js('window.porta.getApproval(' + JSON.stringify(fresh.id) + ')');
    const details = await js('window.porta.sessionDetail(' + JSON.stringify(fresh.sessionId) + ')');
    const tools = details.messages
      .flatMap((m) => m.parts)
      .filter((p) => p.type === 'tool_result')
      .slice(-2);
    throw new Error('提案磁盘结果不符 ' + JSON.stringify({ status: approval.status, tools }), {
      cause: error,
    });
  }
  await js('window.porta.decideApproval(' + JSON.stringify(fresh.id) + ',true)');
  history = await ledger();
  const agent = history.find((c) => c.actor === 'agent-proposal');
  assert.equal(history.filter((c) => c.actor === 'agent-proposal').length, 1);
  assert.equal(agent.approvalId, fresh.id);
  assert.equal(agent.runId, fresh.runId);
  assert.ok(agent.messageId);
  await ctrlS();
  await wait('Boolean(document.querySelector("[data-draft-conflict]"))');
  assert.equal(await js(editorValueExpr(editorCss) + '.replaceAll("\\r\\n","\\n")'), invalid);
  await expectBytes(approved);
  await discard();

  await click('刷新文件审阅');
  await action('[data-change-actor="agent-proposal"]', '撤回此项改动');
  await expectBytes(manual);
  await click('刷新文件审阅');
  await action('[data-change-actor="manual-save"]', '撤回此项改动');
  await expectBytes(original);
  await waitReceipt(c => c.actor === 'undo' && c.revertsChangeId === agent.id);
  await send('CREATE_PROPOSAL');
  const created = await latestApproval();
  await click('批准执行');
  await text('RESULT_CREATE_PROPOSAL');
  const newlyCreated = path.join(a.rootPath, 'new-note.txt');
  assert.equal(await fs.readFile(newlyCreated, 'utf8'), 'new from model\n');
  await hit('[data-file-location="new-note.txt"][data-line="1"]');
  await verifyTab(a.workspaceId, 'new-note.txt');
  const creation = (await ledger('new-note.txt')).find((c) => c.approvalId === created.id);
  assert.equal(creation.beforeSha256, null);
  await wait(
    'document.querySelector(\'[data-worktree-patch="untracked"]\')?.textContent.includes("+new from model")',
  );
  await action('[data-change-id="' + creation.id + '"]', '撤回此项改动');
  await until(async () => !(await fs.stat(newlyCreated).catch(() => undefined)), '撤回新建文件');
  await wait('document.querySelector(".wd-document-scroll")?.textContent.includes("FILE_NOT_FOUND")');
  assert.ok(
    (await ledger('new-note.txt')).some((c) => c.revertsChangeId === creation.id && c.afterSha256 === null),
  );
  await hit(tab);
  await draft(manual);
  await ctrlS();
  await expectBytes(manual);
  await send('CHECK_VALID');
  await latestApproval();
  await click('批准执行');
  await text('RESULT_CHECK_VALID');
  await click('查看 Git 存档地图');
  await text('fixture auth header baseline');
  // 选择正确的历史文件；文件列表中的首项可能是其他受控夹具。
  const fileRow =
    '[...document.querySelectorAll(".gv-file-row")].find(b=>b.innerText.includes(' +
    JSON.stringify(rel) +
    '))';
  await wait('Boolean(' + fileRow + ')');
  await js(fileRow + '.click()');
  await click('查看工作区文件');
  await verifyTab();
  await click('刷新文件审阅');
  await wait(
    'document.querySelector(\'[data-worktree-patch="unstaged"]\')?.textContent.includes("Authorization: auth")',
  );
  const uncommitted = git(a.rootPath, 'diff', '--', rel);
  assert.ok(uncommitted.includes('+  const headers: Record<string, string> = { Authorization: auth };'));
  const beforeRestore = sha(await disk());
  await click('预览单文件恢复');
  const previewPanel = 'document.querySelector(\'[aria-label="单文件恢复预览"]\')';
  await wait(
    previewPanel +
      '?.textContent.includes(' +
      JSON.stringify(git(a.rootPath, 'rev-parse', 'HEAD')) +
      ') && ' +
      previewPanel +
      '?.textContent.includes("Authorization: auth")',
  );
  await expectBytes(manual);
  const editedElsewhere = fileBytes(manual.replace('return headers;', 'return { ...headers };'));
  await fs.writeFile(file, editedElsewhere);
  await click('确认恢复此文件');
  await text('PREIMAGE_CONFLICT');
  assert.deepEqual(await disk(), editedElsewhere);
  assert.equal((await ledger()).filter((c) => c.actor === 'vault-restore').length, 0);
  await fs.writeFile(file, fileBytes(manual));
  await click('预览单文件恢复');
  await wait(
    'document.querySelector(\'[aria-label="单文件恢复预览"]\')?.textContent.includes("Authorization: auth")',
  );
  await click('确认恢复此文件');
  await expectBytes(original);
  history = await ledger();
  await waitReceipt(c => c.actor === 'vault-restore');
  const restore = (await ledger()).find((c) => c.actor === 'vault-restore');
  for (const actor of ['manual-save', 'agent-proposal', 'vault-restore'])
    await wait('Boolean(document.querySelector(\'[data-change-actor="' + actor + '"]\'))');
  assert.equal(restore.commitSha, git(a.rootPath, 'rev-parse', 'HEAD'));
  assert.equal(restore.beforeSha256, beforeRestore);
  assert.equal(restore.afterSha256, logs.hashes.baseline);
  await action('[data-change-id="' + agent.id + '"]', '返回提案消息');
  await wait(
    'document.querySelector(' +
      JSON.stringify('#message-' + agent.messageId) +
      ')?.dataset.highlighted==="true"',
    '定位实际模型提案消息',
  );
  assert.equal(await fs.readFile(path.join(a.rootPath, 'neighbor.txt'), 'utf8'), 'neighbor dirty\n');
  assert.match(git(a.rootPath, 'diff', '--cached', '--', 'neighbor.txt'), /\+staged/);

  await draft(invalid);
  await click('保存手改');
  await expectBytes(invalid);
  await send('CHECK_INVALID');
  await latestApproval();
  await click('批准执行');
  await text('RESULT_CHECK_INVALID');
  const diag = '[data-file-location="' + rel + '"][data-line="4"]';
  const failedMessage = (await detail()).messages.find((m) =>
    m.parts.some((p) => p.type === 'tool_result' && JSON.stringify(p.toolResult).includes('TS2322')),
  );
  assert.ok(failedMessage, 'Core 已提交的真实 tsc 失败结果');
  const article = '#message-' + failedMessage.id;
  await action(article, '展开 1 步工具调用');
  await wait('document.querySelector(' + JSON.stringify(article) + ')?.textContent.includes("TS2322")');
  await hit(article + ' ' + diag);
  await verifyTab();
  await click('刷新文件审阅');
  const newest = (await ledger()).find(
    (c) => c.actor === 'manual-save' && c.afterSha256 === sha(fileBytes(invalid)),
  );
  await fs.writeFile(file, fileBytes(manual));
  await action('[data-change-id="' + newest.id + '"]', '撤回此项改动');
  await text('PREIMAGE_CONFLICT');
  await expectBytes(manual);
  await discard();
  await click('刷新文件审阅');
  await wait(
    'document.querySelector(".wd-document-scroll")?.dataset.sha256===' + JSON.stringify(logs.hashes.manual),
  );
  await highlighted(3, 4);
  const before = (await detail()).runs.length;
  await fs.writeFile(file, fileBytes(original));
  await send('STALE_SELECTION');
  await wait('Boolean(document.querySelector("[data-selection]"))');
  await text('选区版本已变化，请移除引用并从磁盘新版重新选择。');
  assert.equal((await detail()).runs.length, before);
  await input('select[aria-label="新会话工作区"]', b.rootPath);
  await click('新建');
  await wait('document.querySelector(".chat-header-title")?.innerText==="新会话 #2"');
  assert.equal(await has('[data-selection]'), false);
  const second = (await js('window.porta.sessions()')).find((s) => s.workspacePath === b.rootPath);
  await assert.rejects(
    js(
      'window.porta.turn(' +
        JSON.stringify(second.id) +
        ',"CROSS_ROOT_SELECTION",crypto.randomUUID(),{selections:' +
        JSON.stringify([
          {
            workspaceId: a.workspaceId,
            relativePath: rel,
            startLine: 3,
            endLine: 4,
            sha256: logs.hashes.baseline,
          },
        ]) +
        '})',
    ),
  );
  console.log(
    'FILES_EVIDENCE ' + JSON.stringify({ ...logs, restore: restore.commitSha, actualUnstaged: uncommitted }),
  );
  console.log('FILE_E2E_OK');
}
