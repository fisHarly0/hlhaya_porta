import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { buildSupportBundlePayload, readRedactedLogTail, writeJsonAtomicStrict } from '../dist/support-bundle.js';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

const BASE_TMP = resolveTestRoot("tests");

test('038 Desktop：readRedactedLogTail 与 buildSupportBundlePayload 尾部截断、双重脱敏与 ENOENT 兼容', async (t) => {
  const dir = path.join(BASE_TMP, `support-bundle-${Date.now()}`);
  await mkdir(dir, { recursive: true });
  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  // 1. Missing log file returns non-fatal empty tail
  const missing = await readRedactedLogTail(path.join(dir, 'missing.log'));
  assert.equal(missing.exists, false);
  assert.equal(missing.lineCount, 0);
  assert.equal(missing.tail, '');

  // 2. Existing log file with secrets & large prefix triggers clean tail truncation + secret masking
  const logFile = path.join(dir, 'host.log');
  const paddingLines = Array.from({ length: 120 }, (_, i) => `[INFO] padding line #${i} ${'x'.repeat(60)}`);
  const fakeOpenAiKey = 'sk-' + 'proj-abcdef1234567890abcdef12';
  const fakeGoogleKey = 'AIza' + 'SyFakeSecretToken1234567890abcdefghij';
  const fakeGwTok = 'porta-' + 'gw-xyz123456';
  const secretLines = [
    '[WARN] upstream call Authorization: Bearer secret-bearer-token-99999 failed',
    `[WARN] proxy url http://alice:superpass123@127.0.0.1:7890?api_key=qsec999 key ${fakeOpenAiKey}`,
    `[WARN] standalone Basic dXNlcjpwYXNzMTIz and ${fakeGwTok} and http://tokonly777@10.0.0.1:8080`,
    '[INFO] normal line ready=true',
  ];
  await writeFile(`${logFile}.1`, '[INFO] rotated previous crash line\n', 'utf8');
  await writeFile(logFile, [...paddingLines, ...secretLines].join('\n') + '\n', 'utf8');

  const bundle = await buildSupportBundlePayload({
    appVersion: '3.1.0',
    platform: 'win32-x64',
    nodeVersion: process.version,
    electronVersion: '45.5.0',
    logPath: logFile,
    maxLogBytes: 4096,
    trustedRootCount: 2,
    restartHistory: { recentRestarts: 1, maxRestartsInWindow: 3, windowMs: 60_000 },
    health: { ok: true, leakedHint: 'Bearer inside-health-secret-token-xyz', apiKey: 'short-secret-value', botToken: 'bot-sec-123' },
    diagnostics: { error: fakeGoogleKey, password: 'plain-password-123', privateKey: 'priv-key-abc' },
  });

  assert.equal(bundle.schemaVersion, 'porta-support-bundle/v1');
  assert.equal(bundle.hostLog.exists, true);
  assert.equal(bundle.hostLog.truncated, true);
  assert.ok(bundle.hostLog.tail.includes('normal line ready=true'));
  const serialized = JSON.stringify(bundle);
  assert.ok(!serialized.includes('secret-bearer-token-99999'));
  assert.ok(!serialized.includes('superpass123'));
  assert.ok(!serialized.includes('qsec999'));
  assert.ok(!serialized.includes('dXNlcjpwYXNzMTIz'));
  assert.ok(!serialized.includes('xyz123456'));
  assert.ok(!serialized.includes('tokonly777'));
  assert.ok(!serialized.includes('abcdef1234567890'));
  assert.ok(!serialized.includes('inside-health-secret-token-xyz'));
  assert.ok(!serialized.includes('short-secret-value'));
  assert.ok(!serialized.includes('bot-sec-123'));
  assert.ok(!serialized.includes('plain-password-123'));
  assert.ok(!serialized.includes('priv-key-abc'));
  assert.ok(!serialized.includes('FakeSecretToken'));

  // 3. Atomic JSON write works cleanly under 2 MiB limit
  const outPath = path.join(dir, 'bundle.json');
  await writeJsonAtomicStrict(outPath, bundle);

  // 4. Small primary host.log pulls remaining context from host.log.1, and huge unbroken line preserves sanitized slice
  const smallLog = path.join(dir, 'small.log');
  await writeFile(`${smallLog}.1`, '[WARN] prior rotated line failed\n', 'utf8');
  await writeFile(smallLog, '[INFO] restarted line\n', 'utf8');
  const rolledTail = await readRedactedLogTail(smallLog, 8192);
  assert.ok(rolledTail.tail.includes('prior rotated line failed'));
  assert.ok(rolledTail.tail.includes('restarted line'));

  const longLog = path.join(dir, 'long.log');
  await writeFile(longLog, 'A'.repeat(12_000) + 'TAIL_END_MARKER', 'utf8');
  const longTail = await readRedactedLogTail(longLog, 4096);
  assert.equal(longTail.truncated, true);
  assert.ok(longTail.tail.includes('TAIL_END_MARKER'));
});
