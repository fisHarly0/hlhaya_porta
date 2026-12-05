import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { sha } from './file-fixture.mjs';

const q = JSON.stringify;

export async function exerciseStudioV2(page, dir) {
  const { js, click, wait, input, text } = page;
  const repo = path.join(dir, 'repo');
  const initialDocBytes = await fs.readFile(path.join(repo, 'storyboard.md'));
  const initialDocSha = sha(initialDocBytes);

  // 1. Save studio credential & create workspace session
  await click('中转路由');
  await input('[aria-label="渠道密钥"]', 'studio-v2-window-token');
  await click('加密写入');
  await text('凭据已加密保存');

  await click('对话与谱系');
  await input('[aria-label="新会话工作区"]', repo);
  await click('新建');
  await wait('document.querySelector(".chat-header-title")?.innerText === "新会话 #1"');

  // 2. Open unified Studio -> Reconcile view (default single mode) & import base image
  await click('创作工坊');
  if (!(await js('Boolean(document.querySelector("[data-studio-reconcile]"))'))) {
    await click('任务队列与对账');
    await wait('Boolean(document.querySelector("[data-studio-reconcile]"))');
  }
  await click('图像工作台');
  await wait('Boolean(document.querySelector(\'[data-studio-kind="image"]\'))');
  await input('[aria-label="导入文件相对路径"]', 'base.png');
  await click('导入参考图');
  await wait('document.querySelectorAll("[data-studio-asset]").length >= 1');
  const baseAssetId = await js('document.querySelector("[data-studio-asset]").dataset.studioAsset');
  await click('查看资产');
  await wait('Boolean(document.querySelector(\'[aria-label="资产配方与血缘"]\'))');

  // 3. Open Interactive Mask Painter Modal & paint strokes on canvas
  await click('绘制局部重绘蒙版');
  await wait('Boolean(document.querySelector("[data-mask-canvas]"))');
  await js(`(() => {
    const c = document.querySelector('[data-mask-canvas]');
    const r = c.getBoundingClientRect();
    const mk = (type, x, y) => new PointerEvent(type, {
      bubbles: true,
      clientX: r.left + x,
      clientY: r.top + y,
      pointerId: 1,
      pointerType: 'mouse',
    });
    c.dispatchEvent(mk('pointerdown', Math.max(2, r.width * 0.2), Math.max(2, r.height * 0.2)));
    c.dispatchEvent(mk('pointermove', Math.max(4, r.width * 0.8), Math.max(4, r.height * 0.8)));
    c.dispatchEvent(mk('pointerup', Math.max(4, r.width * 0.8), Math.max(4, r.height * 0.8)));
  })()`);
  await click('保存蒙版并填入配方');
  await wait('!document.querySelector("[data-mask-canvas]")');
  await text('局部重绘蒙版已保存并填入配方');

  // Verify draft.reference and draft.mask auto-populated & run masked edit job
  await click('高级参数');
  await wait('document.querySelector(\'[aria-label="蒙版"]\')?.value !== ""');
  const maskAssetId = await js('document.querySelector(\'[aria-label="蒙版"]\').value');
  const refVal = await js('document.querySelector(\'[aria-label="参考图"]\').value');
  assert.equal(refVal, baseAssetId);
  assert.notEqual(maskAssetId, baseAssetId);

  await input('[aria-label="生成提示词"]', '局部重绘窗边暖光');
  await click('预览外发内容');
  await wait('Boolean(document.querySelector(\'[aria-label="外发范围确认"]\'))');
  await click('确认提交任务');
  await wait('document.querySelectorAll(\'[data-job-status="completed"]\').length >= 1');

  // 4. Open A/B Lightbox comparison
  await click('A/B 对比检视');
  await wait('Boolean(document.querySelector("[data-ab-lightbox]"))');
  await js(`(() => {
    const s = document.querySelector('[aria-label="叠映对比分割比例"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(s, '35');
    s.dispatchEvent(new Event('input', { bubbles: true }));
    s.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await wait('document.querySelector("[data-ab-split]")?.dataset.abSplit === "35"');
  await click('左右并排');
  await wait('Boolean(document.querySelector(".studio-ab-side"))');
  await click('关闭');
  await wait('!document.querySelector("[data-ab-lightbox]")');

  // 5. Switch to Storyboard mode, bind manuscript lines, generate Shot 1 & Shot 2 frames + Shot 1 video
  await click('分镜故事板');
  await wait('Boolean(document.querySelector("[data-storyboard-view]"))');

  await input('[aria-label="分镜 1 提示词"]', '第一镜海雾远景');
  await input('[aria-label="分镜 1 文稿路径"]', 'storyboard.md');
  await input('[aria-label="分镜 1 起始行"]', '2');
  await input('[aria-label="分镜 1 结束行"]', '2');

  await input('[aria-label="分镜 2 提示词"]', '第二镜灯塔近景');
  await input('[aria-label="分镜 2 文稿路径"]', 'storyboard.md');
  await input('[aria-label="分镜 2 起始行"]', '3');
  await input('[aria-label="分镜 2 结束行"]', '3');

  // Generate Shot 1 first frame
  await js(`(() => {
    const btn = [...document.querySelector('[data-storyboard-shot="1"]').querySelectorAll('button')]
      .find((b) => b.textContent.trim() === '生成分镜首帧');
    btn.click();
  })()`);
  await wait('document.querySelector(\'[data-storyboard-shot="1"]\')?.textContent.includes("首帧就绪")');

  // Generate Shot 2 first frame
  await js(`(() => {
    const btn = [...document.querySelector('[data-storyboard-shot="2"]').querySelectorAll('button')]
      .find((b) => b.textContent.trim() === '生成分镜首帧');
    btn.click();
  })()`);
  await wait('document.querySelector(\'[data-storyboard-shot="2"]\')?.textContent.includes("首帧就绪")');

  // Handoff Shot 1 to Video clip
  await js(`(() => {
    const btn = [...document.querySelector('[data-storyboard-shot="1"]').querySelectorAll('button')]
      .find((b) => b.textContent.trim() === '流转生成分镜视频');
    btn.click();
  })()`);
  await wait('document.querySelector(\'[data-storyboard-shot="1"]\')?.textContent.includes("视频就绪")');

  // Sequential player step
  await click('下一镜');
  await wait('document.querySelector("[data-storyboard-player]")?.dataset.activeShot === "2"');

  // Export Storyboard Archive (lineage.json)
  await click('导出分镜归档');
  await wait('Boolean(document.querySelector("[data-export-lineage]"))');

  // 6. Modify manuscript on disk & verify live shot-level drift alert
  const updatedDoc = initialDocBytes.toString('utf8').replace('第一镜：窗边晨雾', '第一镜：河畔狂风');
  const updatedDocSha = sha(Buffer.from(updatedDoc, 'utf8'));
  await fs.writeFile(path.join(repo, 'storyboard.md'), updatedDoc, 'utf8');
  await click('重检文稿漂移');
  await wait(
    'document.querySelector(\'[data-shot-drift="1"]\')?.textContent.includes(' +
      q(initialDocSha.slice(0, 16)) +
      ') && document.querySelector(\'[data-shot-drift="1"]\')?.textContent.includes(' +
      q(updatedDocSha.slice(0, 16)) +
      ')',
  );

  await fs.writeFile(
    path.join(dir, 'studio-v2-receipt.json'),
    JSON.stringify({ maskAssetId, initialDocSha, updatedDocSha }),
    'utf8',
  );
}
