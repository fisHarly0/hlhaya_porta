import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryService } from '../dist/memory-service.js';

test('memory budget keeps whole records including escaped text and does not split emoji', async () => {
  const first = { scope: 'repo', category: 'decision', content: '页'.repeat(7900) };
  const large = { ...first, content: '🌱'.repeat(3999) };
  const small = { ...first, content: '完整短句' };
  const bus = { workspace: { verify: async () => {}, root: process.cwd(), identity: 'fixture' } };
  const service = await MemoryService.open({ list: () => [first,large,small] }, () => bus, [], '');
  const prefix = await service.prefix('local');
  const [, ...rows] = prefix.split('\n');
  assert.ok(rows.join('\n').length <= 16000);
  assert.deepEqual(rows.map(x => JSON.parse(x)), [first,small]);
});

test('a single oversize memory produces no empty header and no partial instruction', async () => {
  const item = { scope: 'session', category: 'preference', content: '"'.repeat(8000) };
  const bus = { workspace: { verify: async () => {}, root: process.cwd(), identity: 'fixture' } };
  const service = await MemoryService.open({ list: () => [item] }, () => bus, [], '');
  assert.equal((await service.prefix('local'))?.length, undefined);
});
