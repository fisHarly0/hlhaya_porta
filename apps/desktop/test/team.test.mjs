import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { teamFixture } from './team-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';
import { verifyExited } from './process-check.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

test(
  '006 正式双工作树窗口：重叠与越权拒绝、改版冻结、接线确认、托盘复核及重启查交付',
  { skip: process.platform !== 'win32', timeout: 360000 },
  async (t) => {
    const base = resolveTestRoot("tests");
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, 'team-006-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }));
    const { events, errors } = await teamFixture(t, dir);
    for (const mode of ['team-start', 'team-restart']) {
      const { output, pids } = await runTestElectron(dir, mode, 'TEAM_WINDOW_OK');
      if (mode === 'team-start') {
        const db = new DatabaseSync(path.join(dir, 'hlhaya_porta', 'core.sqlite'), { readOnly: true });
        try {
          const workers = db
            .prepare(
              "SELECT DISTINCT json_extract(entry,'$.details.pid') AS pid FROM native_audit WHERE json_extract(entry,'$.event')='worker_registered'",
            )
            .all()
            .map((row) => row.pid);
          assert.ok(workers.length >= 7);
          assert.ok(workers.every((pid) => Number.isSafeInteger(pid) && pid > 0));
          await verifyExited('PROCESS_IDS ' + JSON.stringify([...new Set([...pids, ...workers])]));
          t.diagnostic('已退出受管执行位 PID ' + workers.join(', '));
        } finally {
          db.close();
        }
      }
      t.diagnostic(mode + ' 已退出 PID ' + pids.join(', '));
      for (const line of output.split(/\r?\n/))
        if (/^TEAM_(SCOPES|REVISION|RESTART) /.test(line)) t.diagnostic(line);
      assert.deepEqual(errors, []);
      assert.equal(events.length, 7);
    }
  },
);
