import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup } from './mcp-fixture.mjs';
import { run } from '../dist/main.js';

const expectedVersion = readFileSync(new URL('../../../VERSION', import.meta.url), 'utf8').trim();

test('024 CLI：porta doctor 与 porta switch 别名对接本机守护进程且不泄露令牌', async (t) => {
  const f = await setup(t);
  const prevHandshake = process.env.HLHAYA_PORTA_HANDSHAKE;
  process.env.HLHAYA_PORTA_HANDSHAKE = f.handshake;
  t.after(() => {
    if (prevHandshake === undefined) delete process.env.HLHAYA_PORTA_HANDSHAKE;
    else process.env.HLHAYA_PORTA_HANDSHAKE = prevHandshake;
  });

  const helpText = await run(['--help']);
  assert.match(helpText, /doctor/);
  assert.match(helpText, /\bswitch\b/);

  const doc = await run(['doctor']);
  assert.equal(doc.ok, true);
  assert.equal(doc.version, expectedVersion);
  assert.equal(doc.state, 'idle');
  assert.equal(doc.mcpReady, true);
  assert.equal(JSON.stringify(doc).includes(f.token), false, 'doctor 输出零令牌泄露');

  const swState = await run(['switch']);
  assert.ok(Array.isArray(swState.clients));
  assert.ok(Array.isArray(swState.profiles));

  await f.call('/api/switchboard/save-profile', { name: 'cli-fast' });
  const applied = await run(['switch', 'profile', 'cli-fast', '--yes']);
  assert.ok(applied);
});
