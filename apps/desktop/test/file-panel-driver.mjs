import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
export function panelDriver(page, win, workspaceId, relativePath) {
  const { js, wait, click, input } = page;
  const q = JSON.stringify;
  const selector = (css) => 'document.querySelector(' + q(css) + ')';
  const editorCss = `[data-cm-editor=${q(relativePath)}] .cm-content`;
  const editorValueExpr = (css = editorCss) =>
    `(()=>{const el=${selector(css)};return el?[...el.querySelectorAll(".cm-line")].map(n=>n.textContent).join("\\n"):""})()`;
  async function hit(css, options = {}) {
    await wait('Boolean(' + selector(css) + ')', css);
    if (options.shift)
      await js(selector(css) + '.dispatchEvent(new MouseEvent("click",{bubbles:true,shiftKey:true}))');
    else await js(selector(css) + '.click()');
  }
  async function has(css) {
    return js('Boolean(' + selector(css) + ')');
  }
  const call = (name, payload, id = workspaceId) =>
    js('window.porta.' + name + '(' + q(id) + ',' + q(payload) + ')');
  const ledger = (path = relativePath) => call('fileChanges', { relativePath: path });
  const read = (path = relativePath, id = workspaceId) => call('readText', { relativePath: path }, id);
  async function until(check, label) {
    for (let i = 0; i < 180; i++) {
      if (await check()) return;
      await delay(50);
    }
    throw new Error('未满足 ' + label + ' · ' + (await js('document.body.innerText')).slice(-700));
  }
  async function draft(value) {
    if (!(await has('.porta-workspace-dock'))) await click('工作区文件');
    if (!(await has(editorCss))) await click('编辑草稿');
    await wait('Boolean(' + selector(editorCss) + ')', editorCss);
    win.focus();
    win.webContents.focus();
    await wait(
      `(() => { const el = ${selector(editorCss)}; if (!el) return false; if (document.activeElement !== el) el.focus(); return document.activeElement === el; })()`,
      'CodeMirror6 获焦',
    );
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'a', modifiers: ['control'] });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'A', modifiers: ['control'] });
    await delay(30);
    await js(`(() => {
      const el = ${selector(editorCss)};
      const dt = new DataTransfer();
      dt.setData('text/plain', ${q(value)});
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    })()`);
    await wait(`${editorValueExpr()} === ${q(value)}`, 'CodeMirror6 草稿写入');
  }
  async function ctrlS() {
    await wait(
      '[...document.querySelectorAll("button")].some(b=>b.innerText.trim()==="保存手改"&&!b.disabled)',
      '可保存草稿',
    );
    win.focus();
    win.webContents.focus();
    await wait(
      `(() => { const el = ${selector(editorCss)}; if (!el) return false; if (document.activeElement !== el) el.focus(); return document.activeElement === el; })()`,
      'CodeMirror6 Ctrl+S 获焦',
    );
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 's', modifiers: ['control'] });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'S', modifiers: ['control'] });
  }
  async function discard() {
    if (
      await js(
        '[...document.querySelectorAll("button")].some(b=>b.innerText.trim()==="采用磁盘新版并丢弃草稿")',
      )
    ) {
      await click('采用磁盘新版并丢弃草稿');
    }
  }
  async function highlighted(rangeStart, rangeEnd) {
    await hit('.wd-code-lines button[data-line="' + rangeStart + '"]');
    await hit('.wd-code-lines button[data-line="' + rangeEnd + '"]', { shift: true });
    await click('引用到对话');
    await wait('Boolean(document.querySelector("[data-selection]"))');
  }
  async function verifyTab(id = workspaceId, path = relativePath) {
    const css = '[role="tab"][data-workspace="' + id + '"][data-path="' + path + '"]';
    await wait('Boolean(' + selector(css) + ')', css);
    assert.equal(await js('document.querySelectorAll(' + q(css) + ').length'), 1);
  }
  async function action(css, label) {
    const expr =
      '[...document.querySelectorAll(' +
      q(css + ' button') +
      ')].find(b=>b.innerText.trim()===' +
      q(label) +
      '&&!b.disabled)';
    await wait('Boolean(' + expr + ')', label);
    await js(expr + '.click()');
  }
  return {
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
  };
}
