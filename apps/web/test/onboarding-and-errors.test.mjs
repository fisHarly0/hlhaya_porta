import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer as httpServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

test('038 Web：错误归因展示、三步引导清单与自定义暗色主题 data-term-scheme 绑定', async (t) => {
  const styles = new Map();
  const dataset = {};
  globalThis.document = {
    documentElement: {
      dataset,
      style: {
        colorScheme: '',
        setProperty(k, v) {
          styles.set(k, v);
        },
      },
    },
  };
  globalThis.window = {
    location: { search: '' },
    matchMedia: () => ({ matches: true }),
  };

  const vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());

  const { formatPortaErrorMessage, presentPortaError } = await vite.ssrLoadModule(
    '/src/shared/error-presenter.ts',
  );
  const { computeOnboardingChecklist } = await vite.ssrLoadModule('/src/shared/OnboardingModal.tsx');
  const { applyThemeToDocument, MODERN_NIGHT_PALETTE, MODERN_DAY_PALETTE } = await vite.ssrLoadModule(
    '/src/theme/tokens.ts',
  );

  const presented = presentPortaError(new Error('PROXY_CONNECT_FAILED'));
  assert.equal(presented.code, 'PROXY_CONNECT_FAILED');
  assert.equal(presented.actionTarget, 'relay-hub');
  const text = formatPortaErrorMessage(new Error('CORE_RESTART_EXHAUSTED'));
  assert.ok(text.includes('CORE_RESTART_EXHAUSTED'));
  assert.ok(text.includes('支持包'));
  const rateMsg = formatPortaErrorMessage(new Error('UPSTREAM_HTTP_429'));
  assert.ok(rateMsg.includes('UPSTREAM_RATE_LIMITED'), `expected UPSTREAM_RATE_LIMITED in ${rateMsg}`);

  const partial = computeOnboardingChecklist({
    mode: 'desktop',
    daemonOnline: true,
    channelCount: 0,
    workspaceCount: 0,
  });
  assert.equal(partial.completedCount, 1);
  assert.equal(partial.allReady, false);

  const ready = computeOnboardingChecklist({
    mode: 'desktop',
    daemonOnline: true,
    channelCount: 2,
    workspaceCount: 1,
  });
  assert.equal(ready.completedCount, 3);
  assert.equal(ready.allReady, true);

  // Dark custom theme must stamp data-term-scheme="dark" for CodeMirror CSS vars
  applyThemeToDocument({
    mode: 'custom',
    styleFamily: 'modern',
    nightScanlines: false,
    custom: {
      presetId: 'obsidian-night',
      palette: MODERN_NIGHT_PALETTE,
      scanlines: false,
      glow: false,
      colorScheme: 'dark',
    },
  });
  assert.equal(dataset.termMode, 'custom');
  assert.equal(dataset.termScheme, 'dark');
  assert.equal(document.documentElement.style.colorScheme, 'dark');
  assert.ok(styles.has('--term-bg'));

  // Light custom theme stamps data-term-scheme="light" so OS dark mode does not override --cm-*
  applyThemeToDocument({
    mode: 'custom',
    styleFamily: 'paper',
    nightScanlines: false,
    custom: {
      presetId: 'ivory-day',
      palette: MODERN_DAY_PALETTE,
      scanlines: false,
      glow: false,
      colorScheme: 'light',
    },
  });
  assert.equal(dataset.termScheme, 'light');
  assert.equal(document.documentElement.style.colorScheme, 'light');
});
