import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createServer as httpServer } from 'node:http';
import { createServer } from 'vite';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { setupDom, makeElement, collect, propsOf } from './ui-fixture.mjs';

async function runtime(t) {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());
  return (p) => vite.ssrLoadModule(p);
}
const path = '/src/zones/relay-hub/switchboard/';
const bundle = {
  version: 1,
  channels: [],
  groups: [],
  profiles: [{ name: 'desk', changes: [{ client: 'aider', mode: 'native' }] }],
};
const preview = {
  previewId: 'fixture-plan',
  channels: [],
  groups: [],
  profiles: ['desk'],
  needsCredentials: [],
  conflicts: [],
};
function page(t) {
  const { doc } = setupDom();
  const root = createRoot(doc.body.appendChild(makeElement('div', doc)));
  t.after(() => act(() => root.unmount()));
  const find = (fn) => collect(doc.body, fn)[0];
  const btn = (name) => propsOf(find((n) => n.tagName === 'BUTTON' && n.textContent === name));
  const by = (name) => propsOf(find((n) => n.attributes?.['aria-label'] === name));
  return {
    doc,
    find,
    btn,
    by,
    render: (component, props) => act(async () => root.render(React.createElement(component, props))),
    click: (name) => act(async () => btn(name).onClick()),
    fill: (name, value) => act(async () => by(name).onChange({ target: { value } })),
  };
}
const perform = async (op, cb) => {
  const value = await op();
  cb?.(value);
};

test('计费与配置包在 HTTP 和桌面桥保留同一载荷，导入确认仅传预览 ID', async (t) => {
  const load = await runtime(t);
  const { switchboardClient } = await load('/src/shared/switchboard-client.ts');
  const mutation = { action: 'limit', rule: { scope: 'global', id: '*', limitUsd: 0.005 } };
  const requests = [],
    calls = [];
  const server = httpServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    requests.push([req.method, req.url, JSON.parse(Buffer.concat(chunks).toString())]);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, data: {} }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });
  const methods = [
    'switchBudget',
    'switchBudgetChange',
    'switchBundleExport',
    'switchBundlePreview',
    'switchBundleApply',
  ];
  const cfg = { baseUrl: 'http://127.0.0.1:' + server.address().port, bootToken: 'fixture-loopback' };
  setupDom();
  window.porta = Object.fromEntries(
    methods.map((k) => [
      k,
      async (...args) => {
        calls.push([k, ...args]);
        return {};
      },
    ]),
  );
  for (const mode of ['live', 'desktop']) {
    const api = switchboardClient({ ...cfg, mode });
    await api.budget();
    await api.changeBudget(mutation);
    await api.exportBundle();
    await api.previewBundle(bundle);
    await api.applyBundle(preview.previewId);
  }
  const bodies = [{}, mutation, {}, { bundle }, { previewId: preview.previewId }];
  assert.deepEqual(
    requests,
    ['budget/view', 'budget/change', 'bundle/export', 'bundle/preview', 'bundle/apply'].map((s, i) => [
      'POST',
      '/api/switchboard/' + s,
      bodies[i],
    ]),
  );
  assert.deepEqual(calls, [
    [methods[0]],
    [methods[1], mutation],
    [methods[2]],
    [methods[3], bundle],
    [methods[4], preview.previewId],
  ]);
});

test('预算弹窗区分未知费用和零美元，100% 放行必须确认所选规则', async (t) => {
  const load = await runtime(t),
    p = page(t);
  const { BudgetSection, dollars } = await load(path + 'BudgetSection.tsx');
  assert.notEqual(dollars(null), dollars(0));
  assert.match(dollars(0.00000001), /</);
  const rule = {
    scope: 'channel',
    id: 'meter',
    limitUsd: 1,
    knownUsd: 1,
    priced: 1,
    unknownUsage: 0,
    unpriced: 0,
    state: 'hard_stop',
    passAvailable: false,
  };
  const view = {
    day: new Date().toISOString().slice(0, 10),
    currency: 'USD',
    rateSource: 'offline fixture',
    rates: [],
    limits: [rule],
    totals: { knownUsd: null, priced: 0, unknownUsage: 3, unpriced: 2, partialUsage: 4 },
  };
  const changes = [];
  await p.render(BudgetSection, {
    api: {
      budget: async () => view,
      changeBudget: async (m) => {
        changes.push(m);
        return { ...view, limits: [{ ...rule, passAvailable: true }] };
      },
    },
    busy: false,
    perform,
    state: { channels: [], groups: [] },
    error: '',
  });
  await p.click('费率与日预算');
  const cost = (k) => p.find((n) => n.attributes?.['data-cost'] === k).textContent;
  assert.equal(cost('unknownUsage'), '3 笔');
  assert.equal(cost('unpriced'), '2 笔');
  assert.equal(cost('partialUsage'), '4 笔');
  assert.doesNotMatch(cost('knownUsd'), /0/);
  await p.click('放行一次');
  assert.deepEqual(changes, []);
  await p.click('取消');
  assert.deepEqual(changes, []);
  await p.click('放行一次');
  await p.click('确认放行一次');
  assert.equal(changes.length, 1);
  const { operationId, ...authorization } = changes[0];
  assert.match(operationId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(authorization, { action: 'allow-once', scope: 'channel', id: 'meter', day: view.day });
  assert.equal(p.btn('已授权一次').disabled, true);
});

test('配置包冲突阻止确认，修改输入作废旧预览，点击导出仅取脱敏对象', async (t) => {
  const load = await runtime(t),
    p = page(t);
  const { ConfigBundleDialog } = await load(path + 'ConfigBundleDialog.tsx');
  const applied = [];
  let conflict = true,
    exports = 0;
  await p.render(ConfigBundleDialog, {
    api: {
      exportBundle: async () => {
        exports++;
        return bundle;
      },
      previewBundle: async () => ({
        ...preview,
        conflicts: conflict ? ['profile:desk'] : [],
        needsCredentials: ['fixture'],
      }),
      applyBundle: async (id) => {
        applied.push(id);
        return { imported: true };
      },
    },
    busy: false,
    perform,
    error: '',
    onClose() {},
  });
  assert.equal(exports, 0);
  await p.click('导出脱敏配置包');
  assert.deepEqual(JSON.parse(p.by('已导出的配置包').value), bundle);
  await p.fill('待导入的配置包', JSON.stringify(bundle));
  await p.click('预览导入');
  assert.equal(p.btn('确认导入配置包').disabled, true);
  assert.match(p.doc.body.textContent, /profile:desk/);
  conflict = false;
  await p.fill('待导入的配置包', '{}');
  assert.equal(p.btn('确认导入配置包'), null);
  await p.click('预览导入');
  assert.deepEqual(applied, []);
  await p.fill('待导入的配置包', JSON.stringify(bundle));
  await p.click('预览导入');
  await p.click('确认导入配置包');
  assert.deepEqual(applied, [preview.previewId]);
  assert.equal(p.btn('确认导入配置包'), null);
  assert.equal(p.by('待导入的配置包').value, '');
});
