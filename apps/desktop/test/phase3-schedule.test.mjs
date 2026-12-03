import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { phase3WindowFixture } from './phase3-window-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';
test(
  '011 正式 Windows 页面巡检间隔、人工提案、手动停启与只读工作区',
  { skip: process.platform !== 'win32', timeout: 240000 },
  async (t) => {
    const { dir, workspace, config } = await phase3WindowFixture(t, 'schedule');
    const name = 'owner.txt',
      original = 'fixture workspace\r\n';
    await fs.writeFile(path.join(workspace, name), original);
    const requests = [];
    const probe = createServer((req, res) => {
      requests.push({ method: req.method, auth: req.headers.authorization, apiKey: req.headers['x-api-key'] });
      res.writeHead(401);
      res.end();
    });
    probe.listen(0, '127.0.0.1');
    await once(probe, 'listening');
    t.after(() => new Promise((resolve) => probe.close(resolve)));
    await config({
      channels: [{
        id: 'health-fixture', name: '本地巡检上游', protocol: 'openai-chat',
        baseUrl: 'http://127.0.0.1:' + probe.address().port,
        credentialRef: 'health-fixture', priority: 1, enabled: true,
      }],
    });
    const run = await runTestElectron(dir, 'phase3-schedules', 'SCHEDULE_WINDOW_PASS');
    assert.deepEqual(await fs.readdir(workspace), [name]);
    assert.equal(await fs.readFile(path.join(workspace, name), 'utf8'), original);
    assert.deepEqual(requests, [{ method: 'HEAD', auth: undefined, apiKey: undefined }]);
    const db = new DatabaseSync(path.join(dir, 'hlhaya_porta', 'core.sqlite'), { readOnly: true });
    try {
      const rules = db.prepare('SELECT body FROM schedules').all().map((r) => JSON.parse(r.body));
      assert.equal(rules.length, 4);
      const failed = rules.find((r) => r.kind === 'git');
      assert.equal(failed.failures, 3);
      assert.equal(failed.paused, true);
      const proposals = db.prepare('SELECT body FROM schedule_proposals ORDER BY rowid').all().map((r) => JSON.parse(r.body));
      assert.deepEqual(proposals.map((p) => p.status), ['acknowledged', 'dismissed']);
      assert.ok(proposals.every((p) => p.summary === '已登记待人工处理建议'));
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM runs').get().n, 0);
    } finally {
      db.close();
    }
    t.diagnostic('4 条规则、2 张提案，Git 连败 3 次自动暂停。上游只收到 1 次无凭据 HEAD，0 次生成。工作区字节一致，退出 PID ' + run.pids.join(', '));
  },
);
