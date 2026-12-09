import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer as httpServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

test('039 Web：summarizeInlineProposalDiff 与 summarizeDiagnosticsReport', async (t) => {
  globalThis.window = { location: { search: '' } };
  const vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());

  const { summarizeInlineProposalDiff } = await vite.ssrLoadModule(
    '/src/workspace-dock/components/InlineDiffReviewPane.tsx',
  );
  const { summarizeDiagnosticsReport } = await vite.ssrLoadModule(
    '/src/workspace-dock/components/ProblemsBar.tsx',
  );

  const diff = summarizeInlineProposalDiff(
    'const a = 1;\nconst b = 2;\n',
    'const a = 10;\nconst b = 2;\nconst c = 3;\n',
  );
  assert.ok(diff.hunks.length >= 1);
  assert.equal(diff.removedCount, 1);
  assert.equal(diff.addedCount, 2);

  const empty = summarizeDiagnosticsReport(null);
  assert.equal(empty.total, 0);
  assert.equal(empty.errors, 0);

  const stats = summarizeDiagnosticsReport({
    scannedAt: '2026-12-10T03:00:00.000Z',
    sources: ['json', 'tsc'],
    truncated: false,
    durationMs: 18,
    items: [
      { path: 'src/a.ts', line: 3, column: 5, severity: 'error', source: 'tsc', code: 'TS2322', message: 'bad' },
      { path: 'src/a.ts', line: 7, column: 1, severity: 'warning', source: 'tsc', code: 'TS6133', message: 'unused' },
      { path: 'bad.json', line: 2, column: 1, severity: 'error', source: 'json', code: 'JSON_SYNTAX', message: 'err' },
    ],
  });
  assert.equal(stats.total, 3);
  assert.equal(stats.errors, 2);
  assert.equal(stats.warnings, 1);
  assert.equal(stats.groupedByPath.length, 2);
  assert.equal(stats.groupedByPath[0].path, 'src/a.ts');
  assert.equal(stats.groupedByPath[0].items.length, 2);
});
