import assert from 'node:assert/strict';
import path from 'node:path';

export async function exercisePipelinesAndEval(page, dir) {
  const { js, click, wait, input, text } = page;
  const repo = path.join(dir, 'repo');

  // 1. 创建绑定工作区的会话
  await click('对话与谱系');
  await input('[aria-label="新会话工作区"]', repo);
  await click('新建');
  await wait('document.querySelector(".chat-header-title")?.innerText === "新会话 #1"');

  // 2. 打开协作抽屉 -> 切换到多阶段流水线
  await click('协作任务');
  await wait('Boolean(document.querySelector(\'[aria-label="原生协作任务"]\'))');
  await click('多阶段流水线');
  await wait('Boolean(document.querySelector(\'[aria-label="多阶段受控研发流水线"]\'))');

  // 3. 填写五阶段流水线配置并启动：首轮改码失败 -> 018 检查自动触发第 2 轮返工 -> 检查通过 -> 只读独立审查通过 -> 锁定交付 SHA
  await input('[aria-label="流水线标题"]', '实窗五阶段返工验收');
  await input('[aria-label="流水线目标文件"]', 'src/calc.mjs');
  await input('[aria-label="流水线契约文件"]', 'contracts/spec.json');
  await input('[aria-label="流水线指令"]', '请将 src/calc.mjs 中的 sum 函数实现为两数相加并通过单测门禁。');
  await click('启动五阶段流水线');

  await wait(
    'document.querySelector("[data-pipeline-status]")?.getAttribute("data-pipeline-status") === "completed"',
  );
  const shaText = await js(
    'document.querySelector(\'[data-testid="pipeline-delivery-sha"]\')?.textContent ?? ""',
  );
  assert.equal(shaText.length, 12, '交付锁定 SHA 摘要已渲染');

  const sessions = await js('window.porta.sessions()');
  const sid = sessions[0].id;
  const list = await js(`window.porta.pipelineList(${JSON.stringify(sid)})`);
  assert.equal(list.length, 1);
  assert.equal(list[0].status, 'completed');
  assert.equal(list[0].reworkCount, 1, '首轮检查失败后自动完成第 2 轮返工');
  assert.ok(list[0].knownCostUsd > 0, '流水线精确计费落库');
  assert.match(list[0].deliverySha256, /^[a-f0-9]{64}$/);
  assert.match(list[0].baseCommit, /^[a-f0-9]{40}$/);

  // 4. 切换到中转路由 -> 打开「批量回归对比」弹窗 -> 运行双候选对比并验证落盘报告
  await click('中转路由');
  await click('批量回归对比');
  await wait('Boolean(document.querySelector(\'dialog[aria-label="渠道与模型批量回归对比"]\'))');

  await input('[aria-label="候选 A 标识"]', '主力模型 GPT-5.4');
  await input('[aria-label="候选 A 模型"]', 'gpt-5.4');
  await input('[aria-label="候选 B 标识"]', '轻量模型 Mini');
  await input('[aria-label="候选 B 模型"]', 'gpt-5.4-mini');

  await click('运行批量回归对比');
  await wait('Boolean(document.querySelector(\'[data-testid="eval-report-table"]\'))');
  await text('主力模型 GPT-5.4');
  await text('2/2 (100%)');
  await text('1/2 (50%)');

  const persistedEvals = await js('window.porta.evalList()');
  assert.equal(persistedEvals.length, 1);
  assert.equal(persistedEvals[0].candidateA.passRate, 1);
  assert.equal(persistedEvals[0].candidateB.passRate, 0.5);
}
