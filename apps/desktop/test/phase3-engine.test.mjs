import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtureEngine } from './phase3-engine-shim.mjs';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { phase3WindowFixture } from './phase3-window-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';

test(
  '010 正式聊天页面区分费用、逐次审批、实时引导冲突与彻底退出',
  {
    skip: process.platform !== 'win32',
    timeout: 240000,
  },
  async (t) => {
    const { dir, workspace, config } = await phase3WindowFixture(t, 'engine');
    const fixture = fileURLToPath(new URL('../../../packages/core/test/engine-fixture.mjs', import.meta.url));
    const exe = await fixtureEngine(dir, fixture);
    await config({
      codexEngine: { executable: exe, model: 'fixture' },
      checkProfiles: [
        { id: 'node-version', label: '版本校验', program: process.execPath, args: ['--version'] },
      ],
    });
    const result = await runTestElectron(dir, 'phase3-engine', 'ENGINE_WINDOW_PASS');
    const reopened = await runTestElectron(dir, 'phase3-engine-reopen', 'ENGINE_RECOVERY_PASS');
    assert.equal(await fs.readFile(path.join(workspace, 'approved.txt'), 'utf8'), 'hello');
    const log = await fs.readFile(path.join(workspace, '.engine-test-log'), 'utf8');
    assert.equal((log.match(/^decision accept$/gm) ?? []).length, 1);
    assert.ok(/^decision (?:decline|cancel)$/m.test(log));
    assert.equal((log.match(/^steer turn-one$/gm) ?? []).length, 2);
    assert.match(log, /thread\/resume/);
    assert.equal((log.match(/^start$/gm) ?? []).length, 5);
    const recorded = [...log.matchAll(/^pid (\d+)$/gm)].map((m) => +m[1]);
    recorded.push(
      ...(await fs.readFile(path.join(workspace, '.engine-shim-pids'), 'utf8'))
        .trim()
        .split(/\s+/)
        .map(Number),
    );
    assert.ok(recorded.length >= 2);
    for (const id of recorded) assert.throws(() => process.kill(id, 0), { code: 'ESRCH' });
    t.diagnostic('正式 Electron 与受控 stdio 夹具进程均退出：' + [...result.pids, ...reopened.pids, ...recorded].join(', '));
  },
);
