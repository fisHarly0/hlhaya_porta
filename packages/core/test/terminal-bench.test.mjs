import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fixture, folder, post, remove } from './util.mjs';

test('验证台交互式流式终端：SSE 推送、stdin 写入、高危确认、Safe Mode 与路径拦截', async (t) => {
  const root = await folder();
  await mkdir(path.join(root, 'sub'), { recursive: true });
  t.after(() => remove(root));

  const pidFile = path.join(root, 'hang-pid.txt');
  await writeFile(
    path.join(root, 'sub', 'prompt.mjs'),
    [
      'console.log("\\x1b[32mPROMPT_READY\\x1b[0m");',
      'process.stdin.setEncoding("utf8");',
      'process.stdin.on("data", (d) => {',
      '  console.log("ECHO:" + d.trim());',
      '  if (d.includes("quit")) process.exit(0);',
      '});',
    ].join('\n'),
    'utf8',
  );
  await writeFile(
    path.join(root, 'hang.mjs'),
    `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); console.log("HANG_UP"); setInterval(() => {}, 1000);`,
    'utf8',
  );

  const { api, daemon, token } = await fixture(t, () => {}, { trustedRoots: [root] });
  const s = (await api('/api/sessions', post({ workspacePath: root }))).data;
  const wsId = s.workspaceId;

  // 1. 非法 ../ cwd 拦截
  const badCwd = await api(
    `/api/workspaces/${wsId}/checks/terminal`,
    post({ command: 'echo bad', cwd: '../' }),
  );
  assert.ok(badCwd.status >= 400);

  // 2. 高危命令未确认触发 409 HIGH_RISK_CONFIRMATION_REQUIRED；确认后允许运行
  const riskyCmd =
    process.platform === 'win32'
      ? `Write-Output 'rm -rf /tmp/fake-confirm'`
      : `echo 'rm -rf /tmp/fake-confirm'`;
  const blockedRisk = await api(
    `/api/workspaces/${wsId}/checks/terminal`,
    post({ command: riskyCmd }),
  );
  assert.equal(blockedRisk.status, 409);
  assert.equal(blockedRisk.error.code, 'HIGH_RISK_CONFIRMATION_REQUIRED');

  const confirmedRisk = await api(
    `/api/workspaces/${wsId}/checks/terminal`,
    post({ command: riskyCmd, confirmedHighRisk: true }),
  );
  assert.equal(confirmedRisk.status, 201);
  assert.equal(confirmedRisk.data.riskHints.includes('递归删除'), true);

  // 等待这条安全输出的高危测试命令自然结束释放并发槽位
  for (let i = 0; i < 60; i++) {
    const r = (await api(`/api/workspaces/${wsId}/checks/runs/${confirmedRisk.data.runId}`)).data;
    if (r.status !== 'running') break;
    await new Promise((res) => setTimeout(res, 40));
  }

  // 3. 合法子目录 sub 下交互脚本 + SSE 实时流 + stdin 写入 + done 收尾
  const cmdPrompt =
    process.platform === 'win32'
      ? `& '${process.execPath}' prompt.mjs`
      : `'${process.execPath}' prompt.mjs`;
  const started = await api(
    `/api/workspaces/${wsId}/checks/terminal`,
    post({ command: cmdPrompt, cwd: 'sub' }),
  );
  assert.equal(started.status, 201);
  assert.equal(started.data.interactive, true);
  assert.equal(started.data.relativeCwd, 'sub');

  const sseRes = await fetch(`${daemon.url}/api/workspaces/${wsId}/checks/runs/${started.data.runId}/events`, {
    headers: { 'X-Porta-Token': token, Accept: 'text/event-stream' },
  });
  assert.equal(sseRes.status, 200);
  const reader = sseRes.body.getReader();
  const decoder = new TextDecoder();
  const frames = [];
  let buf = '';

  const pump = (async () => {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let sep;
      while ((sep = buf.indexOf('\n\n')) !== -1) {
        const chunk = buf.slice(0, sep);
        buf = buf.slice(sep + 2);
        const line = chunk.split('\n').find((l) => l.startsWith('data:'));
        if (line) frames.push(JSON.parse(line.slice(5).trimStart()));
      }
    }
  })();

  // 等待 PROMPT_READY 后通过 /stdin 发送两行交互输入并收到 done
  for (let i = 0; i < 80; i++) {
    if (frames.some((f) => f.type === 'chunk' && f.text.includes('PROMPT_READY'))) break;
    await new Promise((res) => setTimeout(res, 40));
  }
  const st1 = await api(
    `/api/workspaces/${wsId}/checks/runs/${started.data.runId}/stdin`,
    post({ input: 'quit\n' }),
  );
  assert.equal(st1.status, 200);
  await pump;

  const doneFrame = frames.find((f) => f.type === 'done');
  assert.ok(doneFrame, 'SSE 应推送 done 帧并关闭');
  assert.equal(doneFrame.snapshot.status, 'passed');
  assert.match(doneFrame.snapshot.output, /ECHO:quit/);
  assert.equal(doneFrame.snapshot.ansiOutput.includes('\x1b[32mPROMPT_READY\x1b[0m'), true);

  // 4. Safe Mode 开启后禁止发起终端命令
  await api(`/api/sessions/${s.id}/extensions/safe-mode`, post({ enabled: true }));
  const safeBlocked = await api(
    `/api/workspaces/${wsId}/checks/terminal`,
    post({ command: 'echo blocked' }),
  );
  assert.equal(safeBlocked.status, 409);
  assert.equal(safeBlocked.error.code, 'SAFE_MODE');
  await api(`/api/sessions/${s.id}/extensions/safe-mode`, post({ enabled: false }));

  // 5. Daemon close() 主动回收活动交互终端子进程（零孤儿 PID）
  const cmdHang =
    process.platform === 'win32'
      ? `& '${process.execPath}' hang.mjs`
      : `'${process.execPath}' hang.mjs`;
  const hangRun = await api(`/api/workspaces/${wsId}/checks/terminal`, post({ command: cmdHang }));
  assert.equal(hangRun.status, 201);
  let childPid = 0;
  for (let i = 0; i < 80; i++) {
    try {
      childPid = Number((await readFile(pidFile, 'utf8')).trim());
      if (childPid > 0) break;
    } catch {}
    await new Promise((res) => setTimeout(res, 40));
  }
  assert.ok(childPid > 0);
  await daemon.close();
  assert.throws(() => process.kill(childPid, 0), '关闭守护进程后交互子进程必须彻底退出');
});
