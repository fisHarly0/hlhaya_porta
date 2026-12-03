import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { exerciseTheme, exercisePaletteOverDraft, navigateWithPalette } from './theme-scenarios.mjs';

export async function exerciseCollaboration(page, win, dir, mode, openTray, processes) {
  const { js, wait, input, click, text } = page;
  const root = path.join(dir, 'repo');
  if (mode === 'native-main') {
    await exerciseTheme(page,win);
    await input('input[aria-label="渠道密钥"]', 'test-005-token');
    await click('加密写入');
    await text('凭据已加密保存');
    await navigateWithPalette(page,win,'对话与谱系','对话与谱系');
    await input('select[aria-label="新会话工作区"]', root);
    await click('新建');
  }
  await wait('document.querySelector(".chat-header-title")?.innerText==="新会话 #1"');
  await click('协作任务');
  await text('新建协作任务');
  const detail = 'document.querySelector("[data-task-id]")';
  async function state(s) {
    await wait(detail + '?.dataset.taskStatus===' + JSON.stringify(s), '任务状态 ' + s);
    const task = await js('window.porta.collaborationTask(' + detail + '.dataset.taskId)');
    if (mode !== 'native-recover')
      for (const event of task.audit) {
        if (event.event === 'worker_registered' && Number.isInteger(event.details.pid))
          processes.add(event.details.pid);
      }
    return task;
  }
  async function submit({ name, media, grant = true }) {
    await click('新建协作任务');
    if (media) await input('select[aria-label="协作任务类型"]', 'media');
    await input('textarea[aria-label="协作任务说明"]', name);
    if (mode === 'native-main' && !media) await exercisePaletteOverDraft(page,win,name);
    if (!media) {
      for (const [step, model] of [
        ['code', 'writer-model'],
        ['review', 'review-model'],
      ]) {
        const css = 'select[aria-label="' + step + ' 目标 1"]';
        const value = await js(
          '[...document.querySelector(' +
            JSON.stringify(css) +
            ').options].find(o=>o.textContent.includes(' +
            JSON.stringify(model) +
            '))?.value',
        );
        assert.ok(value, '目录包含 ' + model);
        await input(css, value);
      }
      await input('textarea[aria-label="协作可写目录"]', 'src');
      await input('textarea[aria-label="协作契约文件"]', 'contract.txt');
      await js('document.querySelector(\'[aria-label="登记检查 types"]\').click()');
      const checkbox =
        '[...document.querySelectorAll("[data-step-editor=review] label")].find(l=>l.textContent.includes("允许外发登记检查摘要")).querySelector("input")';
      await js(checkbox + '.click()');
    } else if (grant) {
      await js('document.querySelector("[data-step-editor=video] input[type=checkbox]").click()');
    }
    await click('保存待批准任务');
    const result = await state('ready');
    assert.equal(result.spec.instruction, name);
    return result.id;
  }
  if (mode === 'native-main') {
    await submit({ name: '修正类型后提交独立复核', media: false });
    await click('批准并执行');
    win.close();
    assert.equal(win.isVisible(), false);
    let finished = false;
    for (let i = 0; i < 140; i++) {
      const report = await js('window.porta.collaborationTask(' + detail + '.dataset.taskId)');
      if (report.status === 'needs_rework') {
        finished = true;
        break;
      }
      await delay(100);
    }
    assert.ok(finished, '窗口关闭到托盘后完成首次检查');
    openTray();
    assert.equal(win.isVisible(), true);
    const failed = await state('needs_rework');
    assert.ok(failed.attempts.some((a) => a.checks?.some((c) => c.id === 'types' && c.exitCode !== 0)));
    await click('授权返工');
    const passed = await state('passed');
    assert.ok(passed.attempts.some((a) => a.checks?.some((c) => c.id === 'types' && c.exitCode === 0)));
    await click('认可本次交付');
    const accepted = await state('accepted');
    assert.equal(accepted.deliveries.at(-1).verdict, 'pass');
    assert.match(await fs.readFile(path.join(root, 'src', 'task.ts'), 'utf8'), /number = 7/);
    const marker = await fs.readFile(path.join(dir, 'check-pids'), 'utf8');
    marker
      .trim()
      .split(/\s+/)
      .map(Number)
      .forEach((pid) => processes.add(pid));
    console.log(
      'NATIVE_CODE ' + JSON.stringify({ spent: accepted.budget.spent, delivery: accepted.deliveries.at(-1) }),
    );
    await submit({ name: '先画首帧再生成五秒视频', media: true });
    await click('修订策略');
    await input('textarea[aria-label="协作任务说明"]', '依照修订策略生成五秒视频');
    await click('发布新版策略');
    await state('paused');
    await click('执行位接收新版');
    await click('复核位接收新版');
    await click('继续已授权步骤');
    const normal = await state('passed');
    assert.equal(normal.specRev, 2);
    assert.ok(normal.attempts.every((a) => a.boundSpecRev === 2));
    assert.deepEqual(
      normal.attempts.map((a) => a.target.channelId),
      ['A', 'B'],
    );
    await submit({ name: '单独核对首帧未授权', media: true, grant: false });
    await click('批准并执行');
    const denied = await state('paused');
    assert.equal(denied.budget.held, 0);
  } else if (mode === 'native-drop') {
    const id = await submit({ name: '复核丢失回执的原始视频作业', media: true });
    await click('批准并执行');
    const lost = await state('submit_uncertain');
    assert.equal(lost.budget.held, 1);
    assert.equal(
      await js(
        '[...document.querySelectorAll(".native-detail button")].some(b=>b.innerText==="批准并执行"||b.innerText==="授权返工")',
      ),
      false,
    );
    await fs.writeFile(path.join(dir, 'lost-task'), id);
    const active = await submit({ name: '退出时核对正在运行的执行实例', media: false });
    await click('批准并执行');
    for (let i = 0; i < 100; i++) {
      if (await fs.stat(path.join(dir, 'waiting-for-quit')).catch(() => null)) break;
      await delay(100);
    }
    await fs.access(path.join(dir, 'waiting-for-quit'));
    const live = await state('running');
    const runningPid = live.audit.find((e) => e.event === 'worker_registered')?.details.pid;
    assert.ok(Number.isInteger(runningPid));
    process.kill(runningPid, 0);
    await fs.writeFile(path.join(dir, 'held-on-quit'), active);
    console.log('NATIVE_ACTIVE_ON_QUIT ' + runningPid);
  } else {
    const prior = await fs.readFile(path.join(dir, 'held-on-quit'), 'utf8');
    await input('select[aria-label="本会话协作任务"]', prior);
    const interrupted = await state('dispatch_uncertain');
    assert.equal(interrupted.budget.held, 1);
    const id = await fs.readFile(path.join(dir, 'lost-task'), 'utf8');
    await input('select[aria-label="本会话协作任务"]', id);
    const restored = await state('submit_uncertain');
    assert.equal(restored.id, id);
    await click('核对原单回执');
    const resolved = await state('passed');
    assert.equal(resolved.budget.held, 0);
    assert.equal(resolved.budget.spent, 2);
    console.log(
      'NATIVE_RECOVERED ' +
        JSON.stringify({
          task: id,
          attempts: resolved.attempts.map((a) => a.idempotencyKey),
          budget: resolved.budget,
        }),
    );
  }
  console.log('NATIVE_WINDOW_OK');
}
