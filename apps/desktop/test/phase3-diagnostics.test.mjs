import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { phase3WindowFixture } from './phase3-window-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';
test(
  '012 正式窗口原生另存为、取消、条数及脱敏诊断字节',
  { skip: process.platform !== 'win32', timeout: 240000 },
  async (t) => {
    const { dir, workspace, config } = await phase3WindowFixture(t, 'diagnostics');
    const secret = randomBytes(24).toString('hex'),
      old = process.env.PORTA_DIAGNOSTIC_CANARY;
    process.env.PORTA_DIAGNOSTIC_CANARY = secret;
    t.after(() => {
      if (old === undefined) delete process.env.PORTA_DIAGNOSTIC_CANARY;
      else process.env.PORTA_DIAGNOSTIC_CANARY = old;
    });
    await config({
      channels: [
        {
          id: 'diag-test',
          name: 'X-Porta-Token: ' + secret,
          protocol: 'openai-chat',
          baseUrl: 'http://127.0.0.1:1',
          credentialRef: 'diag-ref',
          enabled: true,
          priority: 1,
        },
      ],
    });
    const run = await runTestElectron(dir, 'phase3-diagnostics', 'DIAGNOSTICS_WINDOW_PASS');
    const file = await fs.readFile(path.join(dir, 'diagnostics.json'), 'utf8'),
      json = JSON.parse(file);
    assert.equal(json.format, 'porta-diagnostics-v1');
    assert.ok(Number.isSafeInteger(json.sqliteSchema));
    assert.equal(json.snapshots.length, 1);
    assert.ok(json.aoci.status);
    for (const value of [secret, 'X-Porta-Token', 'porta-gw-', workspace, dir, 'diag-ref'])
      assert.equal(file.includes(value), false);
    const vault = new DatabaseSync(path.join(dir, 'hlhaya_porta', 'credentials.sqlite'), { readOnly: true });
    try {
      const row = vault.prepare('SELECT encrypted FROM vault WHERE ref=?').get('diag-ref');
      assert.ok(row.encrypted instanceof Uint8Array);
      for (const fmt of ['base64', 'hex'])
        assert.equal(file.includes(Buffer.from(row.encrypted).toString(fmt)), false);
    } finally {
      vault.close();
    }
    t.diagnostic(
      '两次真实 Windows 保存框，本次成功导出一份仅含一条健康快照的诊断；退出 PID ' + run.pids.join(', '),
    );
  },
);
