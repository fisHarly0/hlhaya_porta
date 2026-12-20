import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer as httpServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { collect, makeElement, propsOf, setupDom } from './ui-fixture.mjs';

test('046 Web：hlhaya 模型广场视图模型、货币/倍率/固定售价边界与门禁渲染', async (t) => {
  globalThis.window = { porta: { plaza: async () => ({ kind: 'closed', revoked: true }) } };

  const vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());

  const vm = await vite.ssrLoadModule('/src/plaza-view-model.ts');
  const { PlazaPanel } = await vite.ssrLoadModule('/src/PlazaPanel.tsx');

  // 1. Production rollout gate stays closed by default per 046-plaza.md §37
  assert.equal(vm.PLAZA_LOGIN_ENABLED, false);

  // 2. Balance respects explicit CNY / USD unit and never turns unknown unit into USD
  assert.equal(
    vm.formatPlazaBalance({ unit: 'CNY', label: '钱包', balance: 28.5, unlimited: false, days: null, models: [], total: null, end: '2026-12-16' }),
    '28.50 CNY',
  );
  assert.equal(
    vm.formatPlazaBalance({ label: '钱包', balance: 18, unlimited: false, days: null, models: [], total: null, end: '2026-12-16' }),
    '余额单位未知',
  );
  assert.equal(vm.formatPlazaBalance(null), '余额未知');

  // 3. Zero user_rate_multiplier is preserved honestly, missing shows 未知, fixed_sale_rate wins over multipliers
  assert.equal(vm.formatMultiplier(0), '0x');
  assert.equal(vm.formatMultiplier(null), '未知');
  assert.equal(vm.formatMultiplier(1.25), '1.25x');

  const groups = [
    {
      id: 1,
      name: '标准分组',
      rate_multiplier: 1.0,
      user_rate_multiplier: 0,
      models: [
        { name: 'gpt-5.4', rate_multiplier: 1.2 },
        { name: 'claude-sonnet-4-6', rate_multiplier: 1.5, fixed_sale_rate: 0.08 },
      ],
    },
    {
      id: 2,
      name: '特惠通道',
      rate_multiplier: 0.6,
      user_rate_multiplier: null,
      models: [{ name: 'gpt-5.4', rate_multiplier: 1.0 }],
    },
  ];

  const fixedDesc = vm.describeModelPricing(groups[0].models[1], groups[0]);
  assert.equal(fixedDesc, '固定售价 0.08');

  const zeroUserDesc = vm.describeModelPricing(groups[0].models[0], groups[0]);
  assert.ok(zeroUserDesc.includes('用户倍率 0x'), zeroUserDesc);
  assert.ok(zeroUserDesc.includes('模型倍率 1.2x'), zeroUserDesc);

  const nullUserDesc = vm.describeModelPricing(groups[1].models[0], groups[1]);
  assert.ok(nullUserDesc.includes('用户倍率 未知'), nullUserDesc);

  // 4. Group-first search & cross-group same-model comparison
  assert.deepEqual(
    vm.searchGroupModels(groups[0], 'claude').map((m) => m.name),
    ['claude-sonnet-4-6'],
  );
  const compared = vm.compareModelsAcrossGroups(groups, 'gpt-5.4');
  assert.equal(compared.length, 2);
  assert.deepEqual(
    compared.map((r) => r.groupName),
    ['标准分组', '特惠通道'],
  );

  // 5. Default SSR render enforces locked gate and preserves fallback to personal key
  const lockedHtml = renderToStaticMarkup(
    createElement(PlazaPanel, { onFallbackPersonalKey: () => {} }),
  );
  assert.ok(lockedHtml.includes('data-plaza-gate="locked"'));
  assert.ok(lockedHtml.includes('PORTA_ENABLED'));
  assert.ok(lockedHtml.includes('返回使用个人密钥'));
  assert.ok(!lockedHtml.includes('使用浏览器登录 hlhaya'));

  // 6. Unlocked render exposes browser login action without guiding key creation
  const unlockedHtml = renderToStaticMarkup(
    createElement(PlazaPanel, { loginEnabled: true, onFallbackPersonalKey: () => {} }),
  );
  assert.ok(unlockedHtml.includes('使用浏览器登录 hlhaya'));
  assert.ok(unlockedHtml.includes('无需创建或粘贴 API Key'));
});

test('Phase 2 Web：PlazaPanel SSE 流式输出、停止生成与 DesktopUpdateCard 更新下载流转', async (t) => {
  const { doc, winListeners } = setupDom();
  const vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());

  const { PlazaPanel } = await vite.ssrLoadModule('/src/PlazaPanel.tsx');
  const { DesktopUpdateCard } = await vite.ssrLoadModule('/src/theme/DesktopUpdateCard.tsx');

  const commands = [];
  let askDeferred = Promise.withResolvers();
  const sessionId = '11111111-1111-4111-8111-111111111111';
  const sha = 'a'.repeat(64);
  window.porta = {
    plaza: async (cmd) => {
      commands.push(cmd);
      if (cmd.action === 'login') {
        return {
          kind: 'ready',
          session: sessionId,
          expiresAt: Date.now() + 60_000,
          report: { unit: 'CNY', label: '钱包', balance: 12.5, unlimited: false, days: null, models: [], total: null, end: '2026-12-20' },
          groups: [
            { id: 1, name: '标准分组', rate_multiplier: 1, user_rate_multiplier: 1, models: [{ name: 'gpt-5.4', rate_multiplier: 1 }] },
          ],
        };
      }
      if (cmd.action === 'ask') {
        return askDeferred.promise;
      }
      if (cmd.action === 'cancel') {
        askDeferred.resolve({ kind: 'error', denied: false, message: '已停止生成。' });
        return { kind: 'answer', text: '' };
      }
      return { kind: 'closed', revoked: true };
    },
    desktopUpdate: async (cmd) => {
      commands.push({ desktopUpdate: cmd });
      if (cmd.action === 'check') {
        return {
          kind: 'checked',
          info: {
            currentVersion: '3.2.0-rc1',
            latestVersion: '3.2.0',
            hasUpdate: true,
            source: 'official',
            downloadUrl: 'https://porta.hlhaya.cn/downloads/Porta-Setup-3.2.0.exe',
            releaseUrl: 'https://porta.hlhaya.cn/#download',
            sha256: sha,
            sizeBytes: 84_000_000,
          },
        };
      }
      if (cmd.action === 'download') {
        return { kind: 'downloaded', filePath: 'C:/Downloads/Porta-Setup-3.2.0.exe', sha256: sha, verified: true };
      }
      return { kind: 'opened' };
    },
  };

  const host = makeElement('div', doc);
  doc.body.appendChild(host);
  const root = createRoot(host);
  t.after(() => act(() => root.unmount()));

  // 1. PlazaPanel streaming + stop + draft preservation
  await act(async () => {
    root.render(React.createElement(PlazaPanel, { loginEnabled: true, onFallbackPersonalKey: () => {} }));
  });
  const btn = (label) => collect(host, (n) => n.tagName === 'BUTTON' && n.textContent.includes(label))[0];
  await act(async () => propsOf(btn('使用浏览器登录 hlhaya')).onClick());
  await act(async () => propsOf(btn('选择')).onClick());
  await act(async () => propsOf(btn('确认并开始对话')).onClick());

  const textarea = () => collect(host, (n) => n.tagName === 'TEXTAREA')[0];
  await act(async () => propsOf(textarea()).onChange({ target: { value: '请流式输出测试' } }));

  let sendPromise;
  await act(async () => {
    sendPromise = propsOf(btn('发送')).onClick();
  });

  const askCmd = commands.find((c) => c.action === 'ask');
  assert.ok(askCmd);
  assert.equal(askCmd.stream, true);
  assert.ok(askCmd.requestId);

  // Dispatch matching & mismatched deltas
  await act(async () => {
    for (const fn of winListeners['porta:plaza-delta'] ?? []) {
      fn({ detail: { session: sessionId, requestId: 'wrong-req', delta: 'SHOULD_IGNORE' } });
      fn({ detail: { session: sessionId, requestId: askCmd.requestId, delta: '流式片段A' } });
    }
  });
  assert.match(host.textContent, /流式片段A/);
  assert.ok(!host.textContent.includes('SHOULD_IGNORE'));

  // Stop generation -> invokes cancel and preserves draft
  await act(async () => {
    await propsOf(btn('停止生成')).onClick();
    await sendPromise;
  });
  assert.ok(commands.some((c) => c.action === 'cancel' && c.session === sessionId));
  assert.match(host.textContent, /已停止本次生成/);
  assert.equal(propsOf(textarea()).value, '请流式输出测试');

  // 2. DesktopUpdateCard check -> download -> verified receipt
  await act(async () => {
    root.render(React.createElement(DesktopUpdateCard, { autoCheckTick: 0 }));
  });
  await act(async () => propsOf(btn('检查更新')).onClick());
  assert.match(host.textContent, /发现新版本 v3\.2\.0/);
  assert.match(host.textContent, /官方主源/);
  await act(async () => propsOf(btn('下载并校验安装包')).onClick());
  assert.match(host.textContent, /已下载并通过 SHA-256 校验/);
  assert.match(host.textContent, /Porta-Setup-3\.2\.0\.exe/);
});
