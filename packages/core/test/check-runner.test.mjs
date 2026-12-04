import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseDiagnosticLocations, stripTerminalControlSequences } from '@hlhaya-porta/capability-bus';
import { fixture, folder, post, remove, until } from './util.mjs';

const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test('018 控制序列剥离、多语言报错位置解析、进程树取消零残留与失败源码选区 Handoff', { timeout: 120000 }, async (t) => {
  const wsRoot = await folder();
  t.after(() => remove(wsRoot));
  await mkdir(path.join(wsRoot, 'src'), { recursive: true });
  await mkdir(path.join(wsRoot, 'scripts'), { recursive: true });

  // 1. 单元测试控制序列剥离与多语言诊断栈解析（含越界与 .env 拦截）
  const dirtyAnsi = '\x1b[31msrc/calc.ts(7,5): error TS2322: bad\x1b[0m\x1b]0;malicious-title\x07\r\n';
  assert.equal(stripTerminalControlSequences(dirtyAnsi), 'src/calc.ts(7,5): error TS2322: bad\n');

  const multiStack = [
    'src/calc.ts(7,5): error TS2322: Type string is not number',
    `  at run (${path.join(wsRoot, 'src/runner.mjs')}:14:9)`,
    `  File "${path.join(wsRoot, 'src/worker.py')}", line 22, in compute`,
    'ValueError: broken',
    '  --> src/engine.rs:9:3',
    '.env:1:1 - secret file must never be exposed',
    '../escape.ts:3:1 - path traversal must never be exposed',
  ].join('\n');

  const parsedLocs = parseDiagnosticLocations(multiStack, wsRoot);
  assert.deepEqual(
    parsedLocs.map((l) => l.label),
    ['src/calc.ts:7', 'src/runner.mjs:14', 'src/worker.py:22', 'src/engine.rs:9'],
  );

  // 2. 准备受控脚本：长时双层子进程树 + 失败带敏感串与编译定位脚本
  const pidsFile = path.join(wsRoot, 'tree-pids.json');
  await writeFile(
    path.join(wsRoot, 'scripts/tree-sleep.mjs'),
    [
      'import { spawn } from "node:child_process";',
      'import { writeFileSync } from "node:fs";',
      'const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });',
      `writeFileSync(${JSON.stringify(pidsFile)}, JSON.stringify({ parent: process.pid, child: child.pid }));`,
      'console.log("\\x1b[36mTREE_READY\\x1b[0m");',
      'setInterval(() => { console.log("HEARTBEAT"); }, 250);',
    ].join('\n'),
  );

  const calcContent = [
    'export function add(a: number, b: number) {',
    '  return a + b;',
    '}',
    '',
    'export function broken(): number {',
    '  // line 6',
    '  return "wrong_type" as unknown as number;',
    '}',
    '',
    'export const tail = 1;',
  ].join('\n');
  await writeFile(path.join(wsRoot, 'src/calc.ts'), calcContent);

  const syntheticKey = ['sk', 'proj', 'checkrunnersecret9876543210abcdef'].join('-');
  await writeFile(
    path.join(wsRoot, 'scripts/fail-tsc.mjs'),
    [
      `console.error("\\x1b[31msrc/calc.ts(7,10): error TS2322: leaked=${syntheticKey}\\x1b[0m");`,
      'process.exit(2);',
    ].join('\n'),
  );

  const f = await fixture(t, (_res) => {}, {
    trustedRoots: [wsRoot],
    checkProfiles: [
      { id: 'host-preset', label: '宿主预设检查', program: process.execPath, args: ['-e', 'console.log("HOST_OK")'] },
    ],
  });

  const wsId = (await f.api('/api/workspaces')).data[0].workspaceId;

  // 3. 宿主预设配置保护（不可覆盖/删除）+ 工作区级检查登记
  const overwriteHost = await f.api(
    `/api/workspaces/${wsId}/checks/profiles`,
    post({ id: 'host-preset', label: '覆写企图', program: process.execPath, args: [] }),
  );
  assert.equal(overwriteHost.status, 409);

  await f.api(
    `/api/workspaces/${wsId}/checks/profiles`,
    post({
      id: 'tree-sleep',
      label: '双层进程树检查',
      program: process.execPath,
      args: ['scripts/tree-sleep.mjs'],
      timeoutMs: 30000,
    }),
  );
  await f.api(
    `/api/workspaces/${wsId}/checks/profiles`,
    post({
      id: 'fail-tsc',
      label: '模拟 TSC 失败',
      program: process.execPath,
      args: ['scripts/fail-tsc.mjs'],
      timeoutMs: 15000,
    }),
  );

  // 4. 启动双层进程树 -> 实时流式读取输出 -> 手动取消并核对父子进程均已 100% 死亡
  const startedTree = (await f.api(`/api/workspaces/${wsId}/checks/run`, post({ profileId: 'tree-sleep' }))).data;
  await until(async () => {
    const snap = (await f.api(`/api/workspaces/${wsId}/checks/runs/${startedTree.runId}`)).data;
    return snap.output.includes('TREE_READY') ? snap : null;
  });
  const treePids = JSON.parse(await readFile(pidsFile, 'utf8'));
  assert.ok(treePids.parent > 0 && treePids.child > 0);

  const cancelled = (
    await f.api(`/api/workspaces/${wsId}/checks/runs/${startedTree.runId}/cancel`, post({}))
  ).data;
  assert.equal(cancelled.status, 'cancelled');
  assert.ok(!cancelled.output.includes('\x1b['), '流式输出必须剥离 ANSI 控制码');

  await until(async () => !isPidAlive(treePids.parent) && !isPidAlive(treePids.child));

  // 5. 运行失败检查 -> 验证敏感串脱敏、报错行定位与一键 Handoff 选区 SHA-256
  const startedFail = (await f.api(`/api/workspaces/${wsId}/checks/run`, post({ profileId: 'fail-tsc' }))).data;
  const failedSnap = await until(async () => {
    const snap = (await f.api(`/api/workspaces/${wsId}/checks/runs/${startedFail.runId}`)).data;
    return snap.status !== 'running' ? snap : null;
  });
  assert.equal(failedSnap.status, 'failed');
  assert.equal(failedSnap.exitCode, 2);
  assert.ok(!failedSnap.output.includes('checkrunnersecret9876543210abcdef'), '检查输出中的密钥必须自动脱敏');
  assert.equal(failedSnap.locations.length, 1);
  assert.equal(failedSnap.locations[0].label, 'src/calc.ts:7');

  const handoff = (
    await f.api(`/api/workspaces/${wsId}/checks/runs/${startedFail.runId}/handoff`, post({}))
  ).data;
  assert.equal(handoff.selections.length, 1);
  assert.equal(handoff.selections[0].relativePath, 'src/calc.ts');
  assert.equal(handoff.selections[0].startLine, 3);
  assert.equal(handoff.selections[0].endLine, 10);
  assert.equal(handoff.selections[0].sha256, sha256(calcContent));
  assert.ok(!handoff.promptText.includes('checkrunnersecret9876543210abcdef'));
  await delay(20);
});
