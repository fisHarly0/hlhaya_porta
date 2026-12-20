import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer as httpServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createServer } from 'vite';
import { collect, makeElement, propsOf, setupDom } from './ui-fixture.mjs';

test('Phase 3 Web：HexHiveDial 悬停检视、双模式切换、三段式顶栏与 MIT 洁净室致谢', async (t) => {
  const { doc } = setupDom();
  const vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());

  const { HexHiveWorkspace } = await vite.ssrLoadModule('/src/zones/chat/hive/HexHiveWorkspace.tsx');
  const { ChatHeaderBar } = await vite.ssrLoadModule('/src/zones/chat/components/ChatHeaderBar.tsx');
  const { AcknowledgmentsModal } = await vite.ssrLoadModule('/src/theme/AcknowledgmentsModal.tsx');

  const host = makeElement('div', doc);
  doc.body.appendChild(host);
  const root = createRoot(host);
  t.after(() => act(() => root.unmount()));

  // 1. HexHiveWorkspace renders SVG dial with 4 seats, live hover inspection, and taskboard switching
  await act(async () => {
    root.render(
      React.createElement(HexHiveWorkspace, {
        conn: { mode: 'mock', baseUrl: '', bootToken: '' },
        availableModels: [{ id: 'gpt-5.4', label: 'gpt-5.4' }],
      }),
    );
  });

  const seatButtons = collect(
    host,
    (n) => n.tagName === 'G' && n.attributes?.role === 'button',
  );
  assert.equal(seatButtons.length, 4);

  // Hovering the reviewer seat updates the Seat Inspector immediately
  const reviewerNode = seatButtons.find((n) =>
    String(n.attributes?.['aria-label'] ?? '').includes('对抗审查席'),
  );
  assert.ok(reviewerNode);
  await act(async () => {
    propsOf(reviewerNode).onMouseEnter();
  });
  assert.match(host.textContent, /专注寻找重定向劫持、许可证污染与并发竞态漏洞/);

  // Switch to Taskboard and create a new task
  const taskTab = collect(
    host,
    (n) => n.tagName === 'BUTTON' && n.textContent.includes('分工任务板'),
  )[0];
  assert.ok(taskTab);
  await act(async () => propsOf(taskTab).onClick());
  const titleInput = collect(
    host,
    (n) => n.tagName === 'INPUT' && n.attributes?.['aria-label'] === '蜂巢任务标题',
  )[0];
  assert.ok(titleInput);
  await act(async () => propsOf(titleInput).onChange({ target: { value: '补齐 Phase 3 蜂巢验收' } }));
  const addBtn = collect(
    host,
    (n) => n.tagName === 'BUTTON' && n.textContent.trim() === '添加任务',
  )[0];
  await act(async () => propsOf(addBtn).onClick());
  assert.match(host.textContent, /补齐 Phase 3 蜂巢验收/);

  // 2. ChatHeaderBar exposes all 3 modes: 工程 | 蜂巢协同 | 纯聊 · 故事
  let pickedMode = '';
  await act(async () => {
    root.render(
      React.createElement(ChatHeaderBar, {
        title: 'Porta Hex Hive',
        isTavern: false,
        chatMode: 'hive',
        hasCurrent: true,
        isDesktopOrLive: false,
        characterName: '伴谈者',
        sidebarCollapsed: false,
        moreMenuOpen: false,
        hasLineagePeers: false,
        compareOpen: false,
        committedCount: 0,
        onToggleSidebar() {},
        onSetMode: (m) => { pickedMode = m; },
        onOpenTavernSheet() {},
        onOpenWorkspaceFiles() {},
        onToggleMoreMenu() {},
        onToggleCompare() {},
        onToggleCollab() {},
        onOpenCompact() {},
        onOpenArchive() {},
      }),
    );
  });
  const modeTabs = collect(host, (n) => n.tagName === 'BUTTON' && n.attributes?.role === 'tab');
  assert.deepEqual(
    modeTabs.map((b) => b.textContent.trim()),
    ['工程', '蜂巢协同', '纯聊 · 故事'],
  );
  await act(async () => propsOf(modeTabs[1]).onClick());
  assert.equal(pickedMode, 'hive');

  // 3. AcknowledgmentsModal transparently credits dsh-Go inspiration with zero AGPL copy
  await act(async () => {
    root.render(React.createElement(AcknowledgmentsModal, { open: true, onClose() {} }));
  });
  assert.match(host.textContent, /ccch1mneyyy\/dsh-Go/);
  assert.match(host.textContent, /严守零源码与零资源拷贝/);
});
