import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {
  CapabilityBus,
  collectWorkspaceDiagnostics,
  findWorkspaceReferences,
  parseTscDiagnosticsOutput,
} from '../dist/index.js';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

const BASE_TMP = resolveTestRoot("tests");

test('039 Capability-Bus：findWorkspaceReferences 与 collectWorkspaceDiagnostics', async (t) => {
  const dir = path.join(BASE_TMP, `ws-diag-${Date.now()}`);
  const srcDir = path.join(dir, 'src');
  const distDir = path.join(dir, 'dist');
  const blobDir = path.join(dir, 'blobs');
  await mkdir(srcDir, { recursive: true });
  await mkdir(distDir, { recursive: true });
  await mkdir(blobDir, { recursive: true });
  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  await writeFile(
    path.join(srcDir, 'helper.ts'),
    [
      'export function computeScore(x: number) {',
      '  return x * 2;',
      '}',
      'export function computeScoreV2(x: number) {',
      '  return computeScore(x) + 1;',
      '}',
    ].join('\n'),
    'utf8',
  );
  await writeFile(
    path.join(srcDir, 'consumer.ts'),
    [
      'import { computeScore } from "./helper.js";',
      'const value = computeScore(10);',
    ].join('\n'),
    'utf8',
  );
  await writeFile(path.join(distDir, 'ignored.js'), 'computeScore(99);\n', 'utf8');
  await writeFile(path.join(dir, 'bad.json'), '{\n  "ok": true,\n  "broken": \n}\n', 'utf8');
  await writeFile(path.join(dir, 'good.json'), '{"ok":true}\n', 'utf8');

  const bus = await CapabilityBus.open(dir, blobDir);
  assert.equal(bus.isReadOnlyTool('find_references'), true);
  assert.equal(bus.isReadOnlyTool('workspace_diagnostics'), true);

  // Word-boundary match must NOT match computeScoreV2, must skip dist/, and sort declaration first
  const refs = await findWorkspaceReferences(bus.workspace, { symbol: 'computeScore' });
  assert.equal(refs.symbol, 'computeScore');
  assert.equal(refs.matches.length, 4);
  assert.equal(refs.matches[0].path, 'src/helper.ts');
  assert.equal(refs.matches[0].line, 1);
  assert.equal(refs.matches[0].isDeclaration, true);
  assert.ok(!refs.matches.some((m) => m.path.includes('dist/')));
  assert.ok(!refs.matches.some((m) => m.line === 4 && m.path === 'src/helper.ts'));

  // Limit truncation
  const limited = await findWorkspaceReferences(bus.workspace, { symbol: 'computeScore', limit: 2 });
  assert.equal(limited.matches.length, 2);
  assert.equal(limited.truncated, true);

  // JSON syntax diagnostics + exact line
  const diag = await collectWorkspaceDiagnostics(bus.workspace, { includeTsc: false });
  assert.deepEqual(diag.sources, ['json']);
  assert.equal(diag.items.length, 1);
  assert.equal(diag.items[0].path, 'bad.json');
  assert.equal(diag.items[0].source, 'json');
  assert.equal(diag.items[0].severity, 'error');

  // Safe tsc parser rejects out-of-workspace escapes, node_modules, redacts secrets & caps maxItems
  const escapeSecret = 'sk-' + 'proj-tscsecret1234567890abcdefghijklmnop';
  const parsed = parseTscDiagnosticsOutput(
    [
      'src/helper.ts(2,3): error TS2322: Type string is not assignable to number.',
      `../outside.ts(1,1): error TS1000: leak ${escapeSecret}`,
      'node_modules/pkg/index.ts(1,1): error TS1000: should be filtered',
      `src/consumer.ts(2,7): warning TS6133: unused variable with key ${escapeSecret}.`,
    ].join('\n'),
    dir,
    10,
  );
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].path, 'src/helper.ts');
  assert.equal(parsed.items[0].code, 'TS2322');
  assert.equal(parsed.items[1].severity, 'warning');
  assert.ok(!parsed.items[1].message.includes('tscsecret123456'));

  const capped = parseTscDiagnosticsOutput(
    'src/helper.ts(1,1): error TS1001: a\nsrc/consumer.ts(1,1): error TS1002: b\n',
    dir,
    1,
  );
  assert.equal(capped.items.length, 1);
  assert.equal(capped.truncated, true);
});
