import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function exerciseMultimodalAndArtifacts(page, win, dir) {
  const meta = JSON.parse(await readFile(path.join(dir, 'multimodal-meta.json'), 'utf8'));
  await page.js("window.porta.saveCredential('019-ref', 'fixture-local')");

  // 1. 新建对话
  await page.click('新建');
  await page.wait('document.querySelector(".chat-header-title")?.innerText.includes("新会话")');

  // 2. 在输入框模拟剪贴板 Ctrl+V 粘贴 PNG 截图 + 拖放超长 .log 文档
  await page.js(
    `(() => {
      const b64 = ${JSON.stringify(meta.pngBase64)};
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const imgFile = new File([bytes], "paste-shot.png", { type: "image/png" });
      const dt = new DataTransfer();
      dt.items.add(imgFile);
      const input = document.querySelector("#porta-chat-input");
      input.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));

      const logLines = Array.from({ length: 420 }, (_, i) => "trace-row-" + (i + 1)).join("\\n");
      const docFile = new File([logLines], "runtime.log", { type: "text/plain" });
      const dropDt = new DataTransfer();
      dropDt.items.add(docFile);
      document.querySelector(".chat-composer-box").dispatchEvent(
        new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dropDt }),
      );
    })()`,
  );

  await page.wait(
    `Boolean(document.querySelector('[data-image-attachment="${meta.expectedPngSha}"]'))`,
    'CAS 图像芯片已挂载',
  );
  await page.wait(
    'document.querySelector(\'[data-doc-attachment="runtime.log"]\')?.innerText.includes("前400/420行")',
    '超长日志截断芯片已挂载',
  );

  // 3. 发送多模态回合，接收包含 HTML 与 SVG 双产物的助手回复
  await page.send('请结合截图与日志输出原型及架构图');
  await page.wait('document.querySelectorAll("[data-artifact-card]").length === 2');

  // 4. 点击第一张 HTML 产物的「预览产物」按钮，验证右侧沙盒预览舱打开并执行严苛零脚本/不透明源/CSP 隔离
  await page.click('预览产物');
  await page.wait('Boolean(document.querySelector(\'iframe[data-artifact-sandbox="html"]\'))');

  const sandboxAttr = await page.js(
    'document.querySelector(\'iframe[data-artifact-sandbox="html"]\').getAttribute("sandbox")',
  );
  assert.equal(sandboxAttr, '', 'HTML 沙盒默认采用零脚本、无同源权限的严格 sandbox=""');

  // 从 Electron 主进程核查子 frame 原生安全属性：已提交至 about:srcdoc 且处于不可逆 null 不透明源
  let frameInfo = null;
  for (let i = 0; i < 80; i++) {
    const childFrame = win.webContents.mainFrame.frames[0];
    if (childFrame && childFrame.url === 'about:srcdoc' && childFrame.origin === 'null') {
      frameInfo = { url: childFrame.url, origin: childFrame.origin };
      break;
    }
    await delay(50);
  }
  assert.deepEqual(frameInfo, { url: 'about:srcdoc', origin: 'null' });

  // 从父渲染层验证提交后的沙盒文档无法同源读取 contentDocument，且内嵌恶意脚本未能污染顶层状态或访问存储
  const isolationCheck = await page.js(
    `(() => {
      const f = document.querySelector('iframe[data-artifact-sandbox="html"]');
      const rect = f.getBoundingClientRect();
      const srcDoc = f.getAttribute('srcdoc') || '';
      return {
        crossOriginNullDoc: f.contentDocument === null,
        hasCspHeader: srcDoc.includes("default-src 'none'") && srcDoc.includes("connect-src 'none'"),
        scriptStripped: !srcDoc.includes('<script>'),
        visibleSize: rect.width > 100 && rect.height > 100,
      };
    })()`,
  );
  assert.deepEqual(isolationCheck, {
    crossOriginNullDoc: true,
    hasCspHeader: true,
    scriptStripped: true,
    visibleSize: true,
  });

  // 5. 切换源码视图再切回，随后点击第二张 SVG 产物的「预览产物」核验渲染与隔离
  await page.click('源码视图');
  await page.wait('Boolean(document.querySelector(".wd-artifact-source"))');
  await page.click('实时预览');

  await page.click('预览产物', true);
  await page.wait('Boolean(document.querySelector(\'iframe[data-artifact-sandbox="svg"]\'))');
  const staticSandbox = await page.js(
    'document.querySelector(\'iframe[data-artifact-sandbox="svg"]\').getAttribute("sandbox")',
  );
  assert.equal(staticSandbox, '', 'SVG 产物预览必须采用零脚本 sandbox=""');
}
