import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { workspaceGrants } from '../dist/workspace-grants.js';

test('慢目录在 Core 确认后才呈现，断开私有 IPC 后清理未决授权', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const child = new EventEmitter();
  child.connected = true;
  let request;
  child.send = (message, confirm) => {
    request = message;
    confirm(null);
  };
  const { register, roots } = workspaceGrants(child, []);
  const root = process.cwd();
  const result = register(root);
  t.mock.timers.tick(60000);
  assert.equal(roots.size, 0);
  child.emit('message', { type: 'workspace-result', id: request.id, path: root });
  assert.deepEqual(await result, { path: root });
  assert.deepEqual([...roots], [root]);
  const pending = register(root);
  child.emit('disconnect');
  await assert.rejects(pending, /REGISTRATION_FAILED/);
});
