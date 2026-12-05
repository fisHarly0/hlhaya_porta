import assert from 'node:assert/strict';

const dialog = '[role="dialog"][aria-label="全局命令面板"]';
const search = dialog + ' input[aria-label="输入命令名称筛选"]';

function key(win, keyCode, modifiers = []) {
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
}
async function openPalette(page, win) {
  win.focus();
  win.webContents.focus();
  key(win, 'k', ['control']);
  await page.wait('document.querySelectorAll(' + JSON.stringify(dialog) + ').length === 1');
  await page.wait('document.activeElement === document.querySelector(' + JSON.stringify(search) + ')');
  assert.ok(
    await page.js(
      '(()=>{const el=document.activeElement,r=el.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el;})()',
    ),
  );
}
export async function navigateWithPalette(page, win, filter, zone) {
  await openPalette(page, win);
  await win.webContents.insertText(filter);
  await page.wait(
    'document.querySelector(\'.cmdk-item[aria-selected="true"] .cmdk-item-title\')?.textContent === ' +
      JSON.stringify('前往：' + zone),
  );
  key(win, 'Enter');
  await page.wait('!document.querySelector(' + JSON.stringify(dialog) + ')');
  await page.wait(
    'document.querySelector(".rail-item.is-active")?.textContent.includes(' +
      JSON.stringify(zone) +
      ')',
  );
}

async function verifyBrandThumbnails(page) {
  await page.js('document.querySelector(\'button[aria-label="外观与主题"]\')?.click()');
  await page.click('图标挑选台');
  await page.wait('document.querySelector(\'[aria-label="品牌与托盘图标挑选工作台"]\')?.textContent.includes("当前配色 P0")');
  await page.click('深底环境');
  await page.text('当前配色 P01');
  await page.click('浅底环境');
  await page.text('当前配色 P07');
  await page.click('切换其他造型 (16款)');
  await page.wait('document.querySelectorAll(".ipm-tile img").length===7');
  const decoded = await page.js(`(async () => {
    const base = new URL('./brand/', location.href).href;
    const vectors = [...document.querySelectorAll('.ipm-tile img')].map(el=>el.src);
    const sheets = [...document.querySelectorAll('.ipm-tactile-crop')].map(el=>getComputedStyle(el).backgroundImage.slice(5,-2));
    const urls = [...new Set([...vectors, ...sheets])];
    const sizes = await Promise.all(urls.map(async url=>{
      const image = new Image(); image.src = url; await image.decode(); return image.naturalWidth;
    }));
    return {local:location.protocol==='file:' && urls.every(url=>url.startsWith(base)), sheets:sheets.length, sizes};
  })()`);
  assert.equal(decoded.local, true);
  assert.equal(decoded.sheets, 8);
  assert.equal(decoded.sizes.length, 9);
  assert.ok(decoded.sizes.every((n) => n > 0));
  await page.click('选好收起');
  await page.wait('!document.querySelector(".ipm-dialog, .theme-sheet") && !!document.querySelector(".porta-rail")');
}

export async function exerciseTheme(page, win) {
  const capture = () =>
    page.js(`(()=>{
    const root=document.documentElement,style=getComputedStyle(root);
    return {mode:root.dataset.termMode,family:root.dataset.styleFamily,scheme:style.colorScheme,
      bgHex:style.getPropertyValue('--term-bg').trim(),bg:getComputedStyle(document.body).backgroundColor};
  })()`);
  const initial = await capture();
  assert.equal(initial.mode, 'system');
  assert.notEqual(initial.family, 'terminal');
  if (initial.scheme === 'light') {
    assert.equal(initial.family, 'paper');
    assert.equal(initial.bgHex, '#f8f6f0');
  } else {
    assert.equal(initial.family, 'modern');
    assert.equal(initial.bgHex, '#131417');
  }
  await verifyBrandThumbnails(page);

  // 打开外观面板验证锁定日间（温润书页）、锁定夜间（现代云白 · 夜）与手动专属「终端黑夜模式」
  await page.js('document.querySelector(\'button[aria-label="外观与主题"]\')?.click()');
  await page.wait('Boolean(document.querySelector(".theme-sheet"))');
  await page.js('[...document.querySelectorAll(".theme-sheet button")].find(b=>b.innerText.includes("锁定日间：温润书页"))?.click()');
  await page.wait('document.documentElement.dataset.termMode==="day" && getComputedStyle(document.body).backgroundColor==="rgb(248, 246, 240)"');

  await page.js('[...document.querySelectorAll(".theme-sheet button")].find(b=>b.innerText.includes("现代云白 · 夜"))?.click()');
  await page.wait('document.documentElement.dataset.termMode==="night" && getComputedStyle(document.body).backgroundColor==="rgb(19, 20, 23)"');

  await page.js('[...document.querySelectorAll(".theme-sheet button")].find(b=>b.innerText.includes("终端黑夜模式"))?.click()');
  await page.wait('document.documentElement.dataset.termMode==="terminal-night" && getComputedStyle(document.body).backgroundColor==="rgb(10, 14, 12)"');
  const termNight = await capture();
  assert.equal(termNight.mode, 'terminal-night');
  assert.equal(termNight.scheme, 'dark');
  assert.equal(termNight.bgHex, '#0a0e0c');

  await page.js('[...document.querySelectorAll(".theme-sheet button")].find(b=>b.innerText.trim()==="关闭")?.click()');
  await page.wait('!document.querySelector(".theme-sheet")');
  await navigateWithPalette(page, win, '中转', '中转路由');
  console.log('NATIVE_THEME ' + JSON.stringify({ termNight, initial, zone: '中转路由' }));
}

export async function exercisePaletteOverDraft(page, win, expected) {
  const draft = 'textarea[aria-label="协作任务说明"]';
  await page.js('document.querySelector(' + JSON.stringify(draft) + ').focus()');
  await openPalette(page, win);
  await win.webContents.insertText('PORTA-UNMATCHED-COMMAND');
  await page.wait('document.querySelector(".cmdk-empty")?.textContent.includes("未找到匹配")');
  key(win, 'Escape');
  await page.wait('!document.querySelector(' + JSON.stringify(dialog) + ')');
  assert.equal(await page.js('document.querySelector(' + JSON.stringify(draft) + ').value'), expected);
  assert.ok(await page.js('Boolean(document.querySelector(".native-card"))'));
}
