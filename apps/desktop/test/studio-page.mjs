import assert from 'node:assert/strict';
import { eventually } from './team-page-driver.mjs';

const q = JSON.stringify;
const label = (s) => '[aria-label="' + s + '"]';
export function studioPage(page, sid) {
  const { js, input, wait, click } = page;
  async function fill(s, value) {
    const selector = label(s);
    await wait('document.querySelector(' + q(selector) + ')?.checkVisibility({ checkOpacity: true })', '显示字段 ' + s);
    await input(selector, String(value));
  }
  async function openAdvanced(kind) {
    const selector = '[aria-controls="studio-advanced-' + kind + '"]';
    if (await js('document.querySelector(' + q(selector) + ')?.getAttribute("aria-expanded") === "false"'))
      await click('高级参数');
    await wait('document.getElementById(' + q('studio-advanced-' + kind) + ')?.checkVisibility()');
  }
  async function choose(s, v) {
    const css = label(s);
    await wait(
      '[...document.querySelector(' + q(css) + ').options].some(o=>o.value===' + q(v) + ')',
      s + ' ' + v,
    );
    await fill(s, v);
  }
  async function zone(kind) {
    await click('创作工坊');
    if (!(await js('Boolean(document.querySelector("[data-studio-reconcile]"))'))) {
      await click('任务队列与对账');
      await wait('Boolean(document.querySelector("[data-studio-reconcile]"))');
    }
    await click(kind === 'image' ? '图像工作台' : '视频工作台');
    await wait('Boolean(document.querySelector(' + q('[data-studio-kind="' + kind + '"]') + '))');
    await choose('工作台会话', sid);
  }
  async function configure(kind, channel, model, prompt, params) {
    await choose('媒体渠道', channel);
    await choose('生成模型', model);
    await fill('生成提示词', prompt);
    await openAdvanced(kind);
    await fill('渠道参数 JSON', JSON.stringify(params));
  }
  function readJobs(kind) {
    return js('window.porta.studioJobs(' + q({ sessionId: sid, kind }) + ')');
  }
  async function submit(kind, prompt, sha) {
    await click('预览外发内容');
    await wait('Boolean(document.querySelector("[data-studio-confirm]"))');
    if (sha)
      await wait('document.querySelector("[data-studio-confirm]")?.textContent.includes(' + q(sha) + ')');
    await click('确认提交任务');
    return eventually(
      '提交 ' + prompt,
      () => readJobs(kind),
      (jobs) => jobs.some((j) => j.request.prompt === prompt),
    ).then((jobs) => jobs.find((j) => j.request.prompt === prompt));
  }
  async function status(id, wanted) {
    return eventually(
      '作业状态 ' + id + ' ' + wanted,
      () => js('window.porta.studioJob(' + q(sid) + ',' + q(id) + ')'),
      (j) => {
        if (j.status === 'failed') throw Error('作业失败 ' + j.reason);
        return j.status === wanted;
      },
    );
  }
  async function rowClick(row, button) {
    const expr =
      '[...document.querySelector(' +
      q(row) +
      ').querySelectorAll("button")].find(e=>!e.disabled && e.innerText.trim()===' +
      q(button) +
      ')';
    await wait('Boolean(' + expr + ')', row + ' ' + button);
    await js('(' + expr + ').click()');
  }
  async function asset(id) {
    return js('window.porta.studioAsset(' + q(sid) + ',' + q(id) + ')');
  }
  async function assetClick(id, action) {
    await detail(id);
    return rowClick(label('资产配方与血缘'), action);
  }
  async function detail(id) {
    const record = await asset(id);
    await rowClick('[data-studio-asset="' + id + '"]', '查看资产');
    await wait(
      'document.querySelector(' +
        q(label('资产配方与血缘')) +
        ')?.querySelector("dd")?.textContent === ' +
        q(id),
    );
    await wait(
      'document.querySelector(' +
        q(label('资产配方与血缘')) +
        ')?.dataset.sourceSha===' +
        q(record.source?.sha256 ?? ''),
    );
    await wait('Boolean(document.querySelector(' + q('[data-preview-sha="' + record.sha256 + '"]') + '))');
    return record;
  }
  async function imported() {
    await fill('导入文件相对路径', 'reference.png');
    await click('导入参考图');
    const rows = await eventually(
      '工作区参考图登记',
      () => js('window.porta.studioAssets(' + q({ sessionId: sid, kind: 'image' }) + ')'),
      (items) => items.some((a) => !a.sourceJobId),
    );
    const source = rows.find((a) => !a.sourceJobId);
    assert.ok(source);
    return source;
  }
  return {
    fill,
    choose,
    zone,
    configure,
    submit,
    status,
    readJobs,
    rowClick,
    asset,
    assetClick,
    detail,
    imported,
  };
}
