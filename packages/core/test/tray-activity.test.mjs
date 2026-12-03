import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../dist/index.js';
import { folder, remove } from './util.mjs';

test('托盘按未核销、待审批、运行和空闲排序，读真实持久化记录', async () => {
  const root = await folder();
  const file = path.join(root,'core.sqlite');
  const store = new Store(file);
  const db = new DatabaseSync(file);
  try {
    assert.equal(store.trayActivity(),'idle');
    db.prepare('INSERT INTO studio_jobs VALUES(?,?,?,?,?)').run('job','workspace','request','hash','{"status":"running"}');
    assert.equal(store.trayActivity(),'running');
    db.exec('PRAGMA foreign_keys=OFF');
    db.prepare('INSERT INTO approvals VALUES(?,?,?,?,?,?,?,?)').run('approval','sid','run','msg','call','pending','{}',null);
    assert.equal(store.trayActivity(),'approval');
    const row = {status:'revoked',attempts:[{held:true,status:'dispatch_uncertain'}]};
    db.prepare('INSERT INTO native_tasks VALUES(?,?,?,?)').run('id','key','sid',JSON.stringify(row));
    assert.equal(store.trayActivity(),'uncertain');
    db.exec("DELETE FROM native_tasks; UPDATE approvals SET status='applied'; DELETE FROM studio_jobs");
    assert.equal(store.trayActivity(),'idle');
  } finally { db.close(); store.close(); await remove(root); }
});
