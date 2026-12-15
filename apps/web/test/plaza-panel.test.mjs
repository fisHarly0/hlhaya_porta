import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer as httpServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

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
