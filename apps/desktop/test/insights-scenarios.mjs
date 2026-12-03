import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import { memories, probes } from './insights-model.mjs';
import { eventually } from './team-page-driver.mjs';

const q = JSON.stringify,
  field = (n) => '[aria-label="' + n + '"]';
export async function exerciseInsights(page, dir, processes) {
  const { js, input, wait, click, text, send } = page,
    root = path.join(dir, 'personal'),
    customer = path.join(dir, 'customer');
  const fill = (label, value) => input(field(label), value);
  async function within(selector, label) {
    const button =
      '[...document.querySelector(' +
      q(selector) +
      ').querySelectorAll("button")].find(b=>!b.disabled && b.innerText.trim()===' +
      q(label) +
      ')';
    await wait('Boolean(' + button + ')', label);
    await js('(' + button + ').click()');
  }
  async function choose(label, value) {
    await wait(
      'Array.from(document.querySelector(' +
        q(field(label)) +
        ')?.options??[]).some(o=>o.value===' +
        q(value) +
        ')',
    );
    await fill(label, value);
  }
  async function session(n) {
    const title = '新会话 #' + n;
    await click('对话与谱系');
    const expr =
      '[...document.querySelectorAll(".chat-graph-card")].find(b=>b.innerText.includes(' + q(title) + '))';
    await wait('Boolean(' + expr + ')');
    await js('(' + expr + ').click()');
    await wait('document.querySelector(".chat-header-title")?.innerText===' + q(title));
  }
  async function ext(sid, tab) {
    await click('扩展与记忆');
    await choose('扩展工作区会话', sid);
    await click(tab);
  }
  async function refreshIndex(session, expectedDrift, expectedOrphan) {
    // One AOCI scan can perform both the status and deep child-process reads.
    const selector = '[aria-label="当前工作区索引状态"]';
    await eventually('等待自动巡检结束', () => js(
      '(()=>{const b=document.querySelector('+q(selector)+')?.querySelector("button");return !!b&&!b.disabled})()'
    ), Boolean, 75000);
    // Observe the full manual refresh; a matching snapshot from the automatic scan is insufficient.
    const result = await js(`new Promise((resolve, reject) => {
      const card=document.querySelector(${q(selector)}), button=card.querySelector('button');
      const timer=setTimeout(()=>{observer.disconnect();reject(Error('手动巡检超时 '+card.innerText))},75000);
      let started=false;
      const observer=new MutationObserver(records=>{
        if(records.some(r=>r.attributeName==='disabled'&&r.oldValue===null))started=true;
        if(started&&!button.disabled){
          clearTimeout(timer);observer.disconnect();resolve({...card.dataset,error:card.querySelector('[role=alert]')?.innerText});
        }
      });
      observer.observe(card,{subtree:true,attributes:true,attributeOldValue:true,attributeFilter:['disabled']});
      button.click();
    })`);
    assert.equal(result.error,undefined);
    assert.equal(result.aociWorkspace,session.workspaceId);
    assert.equal(result.drift,String(expectedDrift));
    if(expectedOrphan!==undefined)assert.equal(result.orphan,String(expectedOrphan));
  }
  await click('中转路由');
  await input(field('渠道密钥'), 'extension-window-token');
  await click('加密写入');
  await text('凭据已加密保存');
  await click('对话与谱系');
  for (const [i, rootPath] of [root, customer].entries()) {
    await choose('新会话工作区', rootPath);
    await click('新建');
    await wait('document.querySelector(".chat-header-title")?.innerText===' + q('新会话 #' + (i + 1)));
  }
  const sessions = await js('window.porta.sessions()');
  const internal = sessions.find((s) => s.workspacePath === root),
    client = sessions.find((s) => s.workspacePath === customer);
  for (const [s, expected] of [
    [internal, 0],
    [client, 1],
  ]) {
    await ext(s.id, '工作区健康');
    await refreshIndex(s,expected);
    await text(s.workspacePath);
  }
  const managed = path.join(root, 'README.md'),
    outside = path.join(dir, 'saved-managed-readme.md');
  await fs.rename(managed, outside);
  try {
    await ext(internal.id, '工作区健康');
    await refreshIndex(internal,1,1);
    const only = await js('window.porta.workspaceAoci(' + q(internal.id) + ')');
    assert.deepEqual([only.missing, only.stale, only.unbaselined, only.orphan], [0, 0, 0, 1]);
  } finally {
    await fs.rename(outside, managed);
  }
  const skills = path.join(customer, '.agents', 'skills', 'fixture-lamp');
  await fs.mkdir(skills, { recursive: true });
  await fs.writeFile(
    path.join(skills, 'SKILL.md'),
    '---\nname: fixture-lamp\ndescription: 临时仓灯光说明\n---\n用柔光。\n',
  );
  async function record(scope, body, sid) {
    await choose('记忆作用域', scope);
    await choose('记忆类别', 'preference');
    await fill('记忆正文', body);
    await click('保存记忆');
    await wait(
      '[...document.querySelectorAll("[data-memory-id]")].some(e=>e.dataset.memoryScope===' +
        q(scope) +
        '&&e.innerText.includes(' +
        q(body) +
        '))',
    );
    const view = await js('window.porta.workspaceMemory(' + q(sid) + ')');
    return view.items.find((i) => i.content === body);
  }
  await ext(internal.id, '记忆与检索');
  for (const [i, m] of memories.slice(0, 3).entries()) {
    const row = await record(i < 2 ? 'global-user' : 'repo', m, internal.id);
    assert.equal(row.status, 'active');
    if (i === 2) {
      assert.equal(row.repoRoot, root);
      assert.match(row.commitSha, /^[a-f0-9]{40}$/);
    }
  }
  await session(1);
  await send(probes.personal);
  await text('已核对 ' + probes.personal);
  await ext(client.id, '记忆与检索');
  await wait('Boolean(document.querySelector(\'[data-memory-policy="client-isolated"]\'))');
  const sessionMemory = await record('session', memories[3], client.id);
  assert.equal(sessionMemory.sourceSessionId, client.id);
  const scratch = await record('session', '一次性受控记忆草稿', client.id);
  const mark = (id) => '[data-memory-id="' + id + '"]';
  await within(mark(scratch.id), '修改记忆');
  await input(mark(scratch.id) + ' ' + field('修订正文'), '已批准的修订草稿');
  await within(mark(scratch.id), '保存修订');
  const view = () => js('window.porta.workspaceMemory(' + q(client.id) + ')');
  const revised = await eventually('修订产生替代关系', view, (v) =>
    v.items.some((x) => x.id === scratch.id && x.status === 'stale' && x.supersededById),
  );
  const successor = revised.items.find((x) => x.id === scratch.id).supersededById;
  await input(mark(successor) + ' ' + field('记忆状态'), 'revoked');
  await eventually('撤销修订后的草稿', view, (v) =>
    v.items.some((x) => x.id === successor && x.status === 'revoked'),
  );
  await within(mark(successor), '删除记忆');
  await within(mark(successor), '确认删除记忆');
  await eventually('删除已撤销的修订', view, (v) => v.items.every((x) => x.id !== successor));
  await fill('检索关键词', 'PORTA_WINDOW');
  await click('检索记忆与会话');
  await text(memories[3]);
  const forced = await js('window.porta.workspaceMemory(' + q(client.id) + ',"PORTA_WINDOW",true)');
  assert.ok(forced.clientProjectIsolated);
  assert.ok(forced.items.some((x) => x.id === sessionMemory.id));
  for (const secret of memories.slice(0, 3)) {
    assert.ok(!JSON.stringify(forced).includes(secret));
    assert.ok(!(await js('document.body.innerText')).includes(secret));
  }
  await session(2);
  await send(probes.customer);
  await text('已核对 ' + probes.customer);
  await ext(client.id, '记忆与检索');
  await fill('检索关键词', '新会话');
  await click('检索记忆与会话');
  const history = await js('window.porta.workspaceMemory(' + q(client.id) + ',"新会话",true)');
  assert.ok(history.sessions.some((s) => s.id === client.id));
  assert.ok(history.sessions.every((s) => s.id !== internal.id));
  await fill('检索关键词', probes.customer);
  await click('检索记忆与会话');
  const uncompressed = await js(
    'window.porta.workspaceMemory(' + q(client.id) + ',' + q(probes.customer) + ',true)',
  );
  assert.ok(
    uncompressed.sessions.some((s) => s.id === client.id && s.summary.includes(probes.customer)),
    '无压缩快照时按真实对话正文检索摘要',
  );
  assert.ok(uncompressed.sessions.every((s) => s.id !== internal.id));
  await ext(client.id, '能力与 Skills');
  await wait('Boolean(document.querySelector(\'[data-project-skill="fixture-lamp"]\'))');
  const skill = '[data-project-skill="fixture-lamp"]';
  await within(skill, '停用 Skill');
  await within(skill, '启用 Skill');
  const server = '[data-mcp-server="fixture"]';
  const toggle =
    '[...document.querySelector(' +
    q(server) +
    ').querySelectorAll("button")].find(b=>!b.disabled && /启用|启动/.test(b.innerText))';
  await wait('Boolean(' + toggle + ')', '登记的测试服务可启用');
  await js('(' + toggle + ').click()');
  await wait('Boolean(document.querySelector(\'[data-mcp-tool="mcp_fixture__save_card"]\'))');
  await session(2);
  await send(probes.tool);
  await wait('document.querySelector("[data-mcp-approval]")?.innerText.includes("mcp_fixture__save_card")');
  const log = path.join(dir, 'fixture-rpc.ndjson');
  const records = async () =>
    (await fs.readFile(log, 'utf8')).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
  let calls = await records();
  const activePid = calls.findLast((x) => x.event === 'started')?.pid;
  assert.ok(Number.isSafeInteger(activePid) && activePid > 0);
  process.kill(activePid, 0);
  processes.add(activePid);
  assert.equal(calls.filter((x) => x.name === 'env_probe').length, 1);
  assert.equal(calls.filter((x) => x.name === 'save_card').length, 0);
  await within('.chat-approval-card.is-pending:has([data-mcp-approval])', '批准执行');
  await text('APPROVED_FIXTURE_CARD');
  calls = await records();
  assert.equal(calls.filter((x) => x.name === 'save_card').length, 1);
  await ext(client.id, '能力与 Skills');
  await click('开启 Safe Mode');
  await wait('!document.querySelector(\'[data-mcp-tool="mcp_fixture__save_card"]\')');
  await session(2);
  await send(probes.safe);
  await eventually(
    'Safe Mode 中仅检索到内置目录',
    () => fs.readFile(path.join(dir, 'model-steps.ndjson'), 'utf8'),
    (trace) => trace.includes(JSON.stringify({ label: probes.safe, index: 1 })),
  );
  await wait(
    '["completed","failed"].some(s=>document.querySelector(".chat-header-actions")?.textContent.includes(s))',
  );
  assert.equal((await records()).filter((x) => x.name === 'save_card').length, 1);
  await click('中转路由');
  await click('路由组与分账遥测');
  await choose('路由模式', 'aggregation');
  await click('应用路由模式');
  await eventually(
    '宿主真实路由',
    () => js('window.porta.routingStatus()'),
    (r) => r.mode === 'aggregation',
  );
  await choose('遥测渠道', 'insights');
  await fill('遥测模型', 'gpt-6-astra');
  await choose('遥测角色', 'planner');
  await click('刷新遥测');
  await wait('Boolean(document.querySelector(\'[data-meter-role][data-unknown-usage="1"]\'))');
  const usage = await js(
    'window.porta.relayUsage({channelId:"insights",role:"planner",model:"gpt-6-astra",hours:24})',
  );
  assert.equal(usage.unknownUsage, 1);
  assert.equal(usage.groups.length, 1);
  const [meter] = usage.groups,
    known = meter.attempts - meter.unknownUsage;
  assert.ok(known > 0);
  assert.equal(meter.role, 'planner');
  assert.equal(meter.inputTokens, 32 * known);
  assert.equal(meter.outputTokens, 7 * known);
  assert.equal(meter.cachedInputTokens, 8 * known);
  assert.equal(meter.cacheRatio, 0.25);
  await ext(client.id, '能力与 Skills');
  await click('关闭 Safe Mode');
  await wait('Boolean(document.querySelector(\'[data-mcp-tool="mcp_fixture__save_card"]\'))');
  const later = await records();
  const live = later.findLast((e) => e.event === 'started')?.pid;
  assert.ok(live && live !== activePid);
  process.kill(live, 0);
  for (const event of await records()) if (Number.isSafeInteger(event.pid)) processes.add(event.pid);
  console.log(
    'INSIGHTS_RUNTIME ' +
      JSON.stringify({
        aligned: internal.workspaceId,
        driftOne: client.workspaceId,
        unknownUsage: usage.unknownUsage,
        groups: usage.groups,
        isolatedQueries: forced.items.length,
        mcpCalls: calls.filter((x) => x.event === 'call').map((x) => x.name),
        mcpPids: [activePid, live],
      }),
  );
  console.log('INSIGHTS_WINDOW_OK');
}
