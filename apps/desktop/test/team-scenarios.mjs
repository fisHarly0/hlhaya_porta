import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { git, sha } from './file-fixture.mjs';
import { checkId, contract, contractDir, protectedFile, webDir } from './team-fixture.mjs';
import { eventually, teamPage, roleLabels } from './team-page-driver.mjs';

const q = JSON.stringify;
const name = '双树窗口改版验收';
async function scopedClick(page, container, label) {
  const expr =
    '[...document.querySelector(' +
    q(container) +
    ').querySelectorAll("button")].find(b=>!b.disabled&&b.innerText.trim()===' +
    q(label) +
    ')';
  await page.wait('(()=>{const b=' + expr + ';if(!b)return false;b.click();return true})()',label);
}
export async function exerciseTeam(page, win, dir, mode, openTray, processes) {
  const { js, wait, input, click, text } = page;
  const { fill, createSessions, create, publish, getCard, card, requests } = teamPage(page, dir);
  const stateFile = path.join(dir, 'saved-team.json');
  if (mode === 'team-restart') {
    const saved = JSON.parse(await fs.readFile(stateFile, 'utf8'));
    await click('对话与谱系');
    await wait('(()=>{const b=[...document.querySelectorAll(".chat-graph-card")].find(b=>b.innerText.includes("新会话 #2"));if(!b)return false;b.click();return true})()', '载入会话 #2');
    await wait('document.querySelector(".chat-header-title")?.innerText==="新会话 #2"');
    await click('全局协作任务');
    await fill('协作关键词', name);
    await fill('协作状态', 'completed');
    await wait(
      '[...document.querySelector(\'[aria-label="协作工作区"]\').options].some(o=>o.value===' +
        q(saved.uiWorkspace) +
        ')',
    );
    await fill('协作工作区', saved.uiWorkspace);
    await click('查找任务');
    const row = '[data-overview-id="' + saved.id + '"]';
    await wait('Boolean(document.querySelector(' + q(row) + '))');
    await scopedClick(page, row, '打开任务');
    await wait('document.querySelector("[data-team-id]")?.dataset.teamId===' + q(saved.id));
    const restored = await getCard(saved.id);
    assert.equal(restored.status, 'accepted');
    assert.equal(restored.specRev, 2);
    assert.equal(restored.requests.at(-1).status, 'fulfilled');
    assert.deepEqual(restored.acks, saved.acks);
    const deliveries = restored.runs.filter((x) => x.boundSpecRev === 2);
    assert.equal(deliveries.length, 2);
    for (const run of deliveries) {
      assert.equal(run.deliveryCommit, saved.commits[run.role]);
      await click('查看交付 ' + run.deliveryCommit.slice(0, 8));
      await wait('document.querySelector("[data-commit-sha]")?.dataset.commitSha===' + q(run.deliveryCommit));
      await text((run.role === 'engineering' ? contractDir : webDir) + '/deliver.ts');
      await js('document.querySelector("[data-commit-sha] details summary").click()');
      await wait(
        'document.querySelector("[data-commit-sha] details[open]")?.innerText.includes(' +
          q(run.role + ':revision-two') +
          ')',
      );
      await click('关闭提交详情');
    }
    assert.deepEqual(await requests(), saved.posts);
    console.log(
      'TEAM_RESTART ' +
        JSON.stringify({
          id: saved.id,
          specRev: restored.specRev,
          commits: saved.commits,
          requests: restored.requests.length,
          posts: saved.posts.length,
        }),
    );
  } else {
    const sessions = await createSessions();
    await click('协作任务');
    await click('双工作树');
    const blocked = await create('双树路径归属验收', 'out-of-scope', sessions, true);
    await wait('Boolean(document.querySelector("[data-overlap-path]"))');
    const register = await getCard(blocked);
    assert.ok(
      register.conflicts.some(
        (x) => x.path === contractDir && x.roles.includes('engineering') && x.roles.includes('ui'),
      ),
    );
    // If UI disables dispatch pre-emptively, also verify the actual host route on the same draft.
    const send = '[...document.querySelectorAll("button")].find(b=>b.innerText.trim()==="批准双树派发")';
    if (await js(send + ' && !(' + send + ').disabled')) await click('批准双树派发');
    await js('window.porta.teamAction(' + q(blocked) + ',{kind:"start",specRev:1}).catch(e=>String(e))');
    const denied = await getCard(blocked);
    assert.deepEqual(denied.runs, []);
    assert.equal(denied.budget.held, 0);
    assert.deepEqual(await requests(), []);
    await click('修订双树分工');
    await click('添加独占路径');
    await fill('独占路径 1', contractDir);
    await fill('路径负责人 1', 'engineering');
    await publish();
    await card(blocked, (s) => s.specRev === 2 && s.conflicts.length === 0, '重新仲裁');
    await click('工程位接收新版');
    await click('界面位接收新版');
    await click('界面位按当前版执行');
    const forbidden = await card(
      blocked,
      (s) => s.runs.some((r) => r.role === 'ui' && r.state !== 'running' && r.state !== 'ready'),
      '越权写最终拒绝',
    );
    assert.ok(forbidden.runs.some((r) => r.role === 'ui' && r.reason));
    for (const root of ['engineering', 'ui'])
      assert.equal(
        await fs.readFile(path.join(dir, root, protectedFile), 'utf8'),
        'export const untouched = true;\n',
      );
    assert.deepEqual(await requests(), [{ model: 'ui-write', phase: 'out-of-scope' }]);
    const child = forbidden.runs.at(-1).id;
    await click('撤销双树授权');
    await click('确认撤销双树授权');
    const revoked = await card(blocked, (s) => s.status === 'revoked', '根授权已撤销');
    assert.equal(revoked.budget.spent, forbidden.budget.spent);
    assert.deepEqual(await requests(), [{ model: 'ui-write', phase: 'out-of-scope' }]);
    // Test the public single-task action surface from the other real session.
    await wait('(()=>{const b=[...document.querySelectorAll(".chat-graph-card")].find(b=>b.innerText.includes("新会话 #1"));if(!b)return false;b.click();return true})()', '载入会话 #1');
    await wait('document.querySelector(".chat-header-title")?.innerText==="新会话 #1"');
    await assert.rejects(
      js('window.porta.collaborationAction(' + q(child) + ',{kind:"rework",specRev:1})'),
      /TEAM_SCOPE_REQUIRED/,
    );
    assert.deepEqual(await requests(), [{ model: 'ui-write', phase: 'out-of-scope' }]);
    console.log(
      'TEAM_SCOPES ' +
        JSON.stringify({
          overlap: contractDir,
          preflightPosts: 0,
          forbidden: forbidden.runs.at(-1).reason,
          childAction: 'denied',
        }),
    );

    await click('协作任务');
    await click('双工作树');
    const id = await create(name, 'revision-one', sessions, false);
    await click('批准双树派发');
    await eventually(
      '首次双边写请求到达本机中转',
      requests,
      (rows) => rows.filter((r) => r.phase === 'revision-one').length === 2,
    );
    await click('修订双树分工');
    await fill('双树验收口径', 'revision-two');
    await fill('改版在途策略', 'finish');
    await publish();
    await card(id, (s) => s.specRev === 2, '改版已持久化');
    await click('界面位接收新版');
    const ack = await card(id, (s) => s.acks.ui.specRev === 2, '界面位已接收新版');
    assert.notEqual(ack.acks.engineering.specRev, 2);
    await fs.writeFile(path.join(dir, 'release-revision-one'), 'release');
    const old = await card(
      id,
      (s) => s.runs.length === 2 && s.runs.every((r) => r.state !== 'running' && r.state !== 'ready'),
      '旧版在途步骤最终状态',
    );
    assert.ok(old.runs.every((r) => r.boundSpecRev === 1));
    assert.ok(old.blockers.some((b) => b.role === 'engineering'));
    assert.ok(old.runs.every((r) => r.startedContractSha256.length === 64));
    await wait('Boolean(document.querySelector("[data-team-blocker][data-role=engineering]"))');
    assert.deepEqual(
      (await requests())
        .filter((r) => r.phase === 'revision-one')
        .map((r) => r.model)
        .sort(),
      ['engineering-write', 'ui-write'],
    );
    await js('window.porta.teamAction(' + q(id) + ',{kind:"accept",specRev:2}).catch(e=>String(e))');
    assert.notEqual((await getCard(id)).status, 'accepted');
    await click('工程位接收新版');

    const currentSha = sha(await fs.readFile(path.join(dir, 'engineering', contract)));
    await click('提出接线请求');
    await fill('接线发起方', 'engineering');
    await fill('接线契约文件', contract);
    await fill('接线契约 SHA', currentSha);
    await fill('接线说明', '按新版核对共享契约');
    await click('发送接线请求');
    await card(id, (s) => s.requests.at(-1)?.status === 'open', '已登记接线请求');
    await click('确认接线请求');
    await card(id, (s) => s.requests.at(-1)?.status === 'acknowledged', '已接收接线');
    await click('标记接线完成');
    await card(id, (s) => s.requests.at(-1)?.status === 'fulfilled', '已完成接线');
    for (const label of Object.values(roleLabels)) await click(label + '按当前版执行');
    win.close();
    assert.equal(win.isVisible(), false);
    const passed = await card(id, (s) => s.status === 'passed', '托盘中双边检查与复核完成', 120000);
    openTray();
    assert.equal(win.isVisible(), true);
    const outputs = passed.runs.filter((r) => r.boundSpecRev === 2);
    assert.equal(outputs.length, 2);
    const commits = {};
    for (const r of outputs) {
      assert.equal(r.delivery.verdict, 'pass');
      assert.equal(r.startedContractSha256, r.deliveredContractSha256);
      assert.ok(r.checks.some((c) => c.id === checkId && c.exitCode === 0));
      const repo = path.join(dir, r.role);
      assert.equal(r.deliveryCommit, git(repo, 'rev-parse', 'HEAD'));
      assert.equal(git(repo, 'status', '--porcelain=v1'), '');
      const target = (r.role === 'engineering' ? contractDir : webDir) + '/deliver.ts';
      assert.ok(git(repo, 'show', 'HEAD:' + target).includes(r.role + ':revision-two'));
      commits[r.role] = r.deliveryCommit;
    }
    assert.equal(outputs[0].deliveredContractSha256, outputs[1].deliveredContractSha256);
    await click('认可双树交付');
    const accepted = await card(id, (s) => s.status === 'accepted', '认可已生效');
    const posts = await requests();
    assert.deepEqual(
      posts
        .filter((x) => x.phase === 'revision-two')
        .map((x) => x.model)
        .sort(),
      ['engineering-review', 'engineering-write', 'ui-review', 'ui-write'],
    );
    assert.equal(posts.length, 7);
    const pids = await fs.readFile(path.join(dir, 'check-pids'), 'utf8');
    for (const pid of pids.trim().split(/\s+/).map(Number)) processes.add(pid);
    await fs.writeFile(
      stateFile,
      JSON.stringify({
        id,
        acks: accepted.acks,
        commits,
        posts,
        uiWorkspace: outputs.find((r) => r.role === 'ui').workspaceId,
      }),
    );
    console.log(
      'TEAM_REVISION ' +
        JSON.stringify({
          id,
          commits,
          contractHash: outputs[0].deliveredContractSha256,
          posts: posts.length,
          budget: accepted.budget,
        }),
    );
  }
  console.log('TEAM_WINDOW_OK');
}
