import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConnectionConfig, saveConnectionConfig } from '../src/shared/desktop-bridge.ts';

test('Web 只记住模式和地址，清理上个版本留下的启动令牌', (t) => {
  const key = 'hlhaya_porta.daemon_conn.v1';
  const address = 'http://127.0.0.1:18790';
  const data = new Map([[key, JSON.stringify({ mode: 'live', baseUrl: address, bootToken: 'old' })]]);
  globalThis.window = {};
  globalThis.localStorage = {
    getItem: (k) => data.get(k),
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  };
  t.after(() => { delete globalThis.window; delete globalThis.localStorage; });
  const cfg = loadConnectionConfig();
  assert.deepEqual(cfg, { mode: 'live', baseUrl: address, bootToken: '' });
  assert.equal('bootToken' in JSON.parse(data.get(key)), false);
  cfg.bootToken = 'current';
  saveConnectionConfig(cfg);
  assert.deepEqual(JSON.parse(data.get(key)), { mode: 'live', baseUrl: address });
  assert.equal(cfg.bootToken, 'current');
  assert.equal(loadConnectionConfig().bootToken, '');
  saveConnectionConfig({ ...cfg, baseUrl: 'https://user:secret@example.org/path?token=secret' });
  assert.doesNotMatch(data.get(key) ?? '', /secret/);
  window.porta = {};
  assert.equal(loadConnectionConfig().mode, 'desktop');
  assert.equal(data.has(key), false);
});
