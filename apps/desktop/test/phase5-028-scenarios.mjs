import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const sdk = createRequire(new URL('../../../packages/cli/package.json', import.meta.url));
const { Client } = sdk('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = sdk('@modelcontextprotocol/sdk/client/stdio.js');
const cliEntry = fileURLToPath(new URL('../../../packages/cli/dist/main.js', import.meta.url));

export async function exerciseInfiniteCanvasAndMcp(page, dir, processes) {
  const { js, click, wait, input } = page;
  const repoPath = path.join(dir, 'repo');

  // 1. 创建绑定工作区的会话并切入「创作工坊 -> 无限画布」
  await wait(`[...document.querySelectorAll('[aria-label="新会话工作区"] option')].some(o => o.value === ${JSON.stringify(repoPath)})`);
  await input('[aria-label="新会话工作区"]', repoPath);
  await click('新建');
  await wait('document.querySelector(".chat-header-title")?.innerText === "新会话 #1"');

  await click('创作工坊');
  await wait('Boolean(document.querySelector(\'section[aria-label="创作工坊"]\'))');
  await click('无限画布');
  await wait('Boolean(document.querySelector("[data-infinite-canvas]"))');

  // 2. 点击「新建文本卡」，填入提示词，从输出端口拖到空白处唤起松手派生菜单 -> 派生图像生成卡并自动连线
  await click('新建文本卡');
  await wait('document.querySelectorAll("[data-canvas-node]").length === 1');
  const txtId = await js('document.querySelector("[data-canvas-node]").dataset.canvasNode');
  await input(`[aria-label="文本卡输入 ${txtId}"]`, '晨雾竹林古亭水墨构图');

  await js(`(() => {
    const outPort = document.querySelector('[data-port-dir="out"][data-node-id="${txtId}"]');
    const stage = document.querySelector('.canvas-stage');
    const r = stage.getBoundingClientRect();
    outPort.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.left + 320, clientY: r.top + 180, button: 0 }));
    stage.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r.left + 560, clientY: r.top + 200, button: 0 }));
    stage.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: r.left + 560, clientY: r.top + 200, button: 0 }));
  })()`);
  await wait('Boolean(document.querySelector("[data-canvas-radial-menu]"))');
  await click('派生图像生成卡');
  await wait('document.querySelectorAll("[data-canvas-node]").length === 2');
  await wait('document.querySelectorAll("[data-canvas-edge]").length === 1');

  // 3. 点击生成器卡片上的「运行节点生成」，验证读取上游连线文本卡、生成图像并自动派生下游结果卡与连线
  const genId = await js('document.querySelector(\'[data-canvas-kind="generator-card"]\').dataset.canvasNode');
  await js(`document.querySelector('[data-run-generator="${genId}"]').click()`);
  await wait('document.querySelectorAll("[data-canvas-node]").length === 3');
  await wait('document.querySelectorAll("[data-canvas-edge]").length === 2');

  // 4. 验证撤销与重做栈（生成结果卡保留，生成器卡撤销后节点数 3 -> 2，重做后 2 -> 3）
  await click('撤销');
  await wait('document.querySelectorAll("[data-canvas-node]").length === 2');
  await click('重做');
  await wait('document.querySelectorAll("[data-canvas-node]").length === 3');

  // 5. 启动外部真实 MCP stdio 客户端对同一工作区调用 porta_canvas_apply，验证 Electron 窗口实时渲染新节点
  const launch = await js('window.porta.mcpLaunch()');
  const transport = new StdioClientTransport({
    command: launch.command,
    args: [cliEntry, 'mcp-serve', '--workspace', repoPath],
    env: {
      ...process.env,
      ...launch.env,
      APPDATA: dir,
      HLHAYA_PORTA_HANDSHAKE: path.join(dir, 'hlhaya_porta', 'runtime.json'),
    },
    stderr: 'pipe',
  });
  const mcpClient = new Client({ name: 'porta-028-e2e', version: '1.0.0' });
  try {
    await mcpClient.connect(transport, { timeout: 12000 });
    if (transport.pid && processes) processes.add(transport.pid);
    const applyRes = await mcpClient.callTool({
      name: 'porta_canvas_apply',
      arguments: {
        opBatchId: 'mcp-live-push-1',
        ops: [
          {
            type: 'add_node',
            node: {
              id: 'mcp-injected-card',
              kind: 'text-card',
              x: 180,
              y: 380,
              width: 240,
              height: 120,
              zIndex: 9,
              label: 'MCP远程协同卡',
              data: { text: '由外部 MCP Agent 实时推送' },
            },
          },
        ],
      },
    });
    assert.equal(applyRes.isError, undefined);
    await wait('Boolean(document.querySelector(\'[data-canvas-node="mcp-injected-card"]\'))');
  } finally {
    if (transport.pid && processes) processes.add(transport.pid);
    await mcpClient.close().catch(() => {});
    await transport.close().catch(() => {});
  }
}
