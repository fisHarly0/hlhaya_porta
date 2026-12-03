import assert from 'node:assert/strict';

const dialog = '[role="dialog"][aria-label="终端命令面板"]';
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
  // 平铺命令层需盖住六分区内容。从实际屏幕命中点验证，即使底下是可输入的任务表单。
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
    'document.querySelector(".porta-statusbar")?.textContent.includes(' +
      JSON.stringify('当前区域: ' + zone) +
      ')',
  );
}

async function verifyBrandThumbnails(page) {
  await page.click('调色台');
  await page.click('打开图标配色台');
  await page.text('当前配色 P07');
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
  assert.ok(decoded.sizes.every(n => n > 0));
  await page.click('选好收起');
  await page.wait('!document.querySelector(".ipm-dialog, .theme-sheet") && !!document.querySelector(".porta-topbar")');
}

export async function exerciseTheme(page, win) {
  const capture = () =>
    page.js(`(()=>{
    const root=document.documentElement,style=getComputedStyle(root),primary=document.querySelector('.theme-switch-bar .ui-btn--primary');
    return {mode:root.dataset.termMode,scheme:style.colorScheme,dim:style.getPropertyValue('--term-dim').trim(),
      prose:style.getPropertyValue('--term-prose').trim(),bg:getComputedStyle(document.body).backgroundColor,
      button:getComputedStyle(primary).backgroundColor};
  })()`);
  await verifyBrandThumbnails(page);
  const day = await capture();
  assert.equal(day.mode, 'day');
  assert.equal(day.scheme, 'light');
  assert.equal(day.bg, 'rgb(245, 242, 233)');
  await page.click('夜间');
  await page.wait(
    'document.documentElement.dataset.termMode==="night" && getComputedStyle(document.body).backgroundColor==="rgb(0, 0, 0)"',
  );
  await page.wait(
    'getComputedStyle(document.querySelector(".theme-switch-bar .ui-btn--primary")).backgroundColor==="rgba(8, 26, 18, 0.58)"',
  );
  const night = await capture();
  assert.deepEqual(night, {
    mode: 'night',
    scheme: 'dark',
    dim: '#00a869',
    prose: '#9fe3c2',
    bg: 'rgb(0, 0, 0)',
    button: 'rgba(8, 26, 18, 0.58)',
  });
  await page.click('白天');
  await page.wait(
    'document.documentElement.dataset.termMode==="day" && getComputedStyle(document.body).backgroundColor==="rgb(245, 242, 233)"',
  );
  await page.click('夜间');
  await page.wait(
    'document.documentElement.dataset.termMode==="night" && getComputedStyle(document.body).backgroundColor==="rgb(0, 0, 0)"',
  );
  assert.deepEqual(await capture(), night);
  await navigateWithPalette(page, win, '中转', '中转路由');
  console.log('NATIVE_THEME ' + JSON.stringify({ night, day, zone: '中转路由' }));
}

export async function exercisePaletteOverDraft(page, win, expected) {
  const draft = 'textarea[aria-label="协作任务说明"]';
  await page.js('document.querySelector(' + JSON.stringify(draft) + ').focus()');
  await openPalette(page, win);
  await win.webContents.insertText('PORTA-UNMATCHED-COMMAND');
  await page.wait('document.querySelector(".cmdk-empty")?.textContent.includes("未匹配")');
  key(win, 'Escape');
  await page.wait('!document.querySelector(' + JSON.stringify(dialog) + ')');
  assert.equal(await page.js('document.querySelector(' + JSON.stringify(draft) + ').value'), expected);
  assert.equal(
    await page.js('getComputedStyle(document.querySelector(".native-card")).backgroundColor'),
    'rgb(2, 11, 7)',
  );
}
