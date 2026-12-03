import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { savePickedEngine } from '../dist/picked-engine.js';

test('原生选程序只认当前子进程对应的回执，断线、拒绝和超时均释放监听器', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const child = new EventEmitter();
  child.connected = true;
  const model = 'local-fixture';
  const executable = path.resolve('codex.exe');
  const settings = { source: 'manual', model, executable, available: true };
  let request;
  child.send = (sent, done) => { request = sent; done(null); };
  const pick = () => savePickedEngine(child, model, executable);
  const reply = (value, id = request.id) => child.emit('message', {
    type: 'picked-engine-result', id, settings: value,
  });
  const good = pick();
  assert.equal(request.type, 'set-picked-engine');
  assert.equal(request.executable, executable);
  reply(null, randomUUID());
  reply(settings);
  assert.deepEqual(await good, settings);
  for (const outcome of ['rejected', 'different', 'timeout', 'disconnect']) {
    const next = pick();
    if (outcome === 'rejected') reply(null);
    if (outcome === 'different') reply({ ...settings, model: 'other' });
    if (outcome === 'disconnect') child.emit('disconnect');
    if (outcome === 'timeout') t.mock.timers.tick(15001);
    await assert.rejects(next, /ENGINE_PICK_REJECTED|CORE_OFFLINE|ENGINE_PICK_RECEIPT_TIMEOUT/);
    assert.deepEqual(child.eventNames(), []);
  }
});
