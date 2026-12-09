import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startCoreSupervisor } from '../dist/core-supervisor.js';
import {
  CoreRestartBudget,
  createRollingLogger,
  redactLogLine,
} from '../dist/rolling-log.js';

const TEST_BASE = process.env.HLHAYA_PORTA_TEST_ROOT || path.join(os.tmpdir(), 'porta-037-tests');

test('037 Desktop：脱敏滚动日志、滑动窗口重启预算与受管 Core 崩溃限流自愈', async (t) => {
  await fs.mkdir(TEST_BASE, { recursive: true });
  const dir = await fs.mkdtemp(path.join(TEST_BASE, 'resilience-037-'));
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  });

  // 1. 敏感凭据与代理口令脱敏断言（含 Proxy-Authorization: Basic <b64> 全字段）
  const secretSk = 'sk-proj-' + 'ABCDEFGHIJKLMNOPQRSTUVWX';
  const redacted = redactLogLine(
    `Bearer tok-secret-1234 Proxy-Authorization: Basic dTE6cDE= proxy=http://alice:hunter2@127.0.0.1:7890 x-api-key: raw999 ${secretSk}`,
  );
  assert.ok(!redacted.includes('tok-secret-1234'));
  assert.ok(!redacted.includes('dTE6cDE='));
  assert.ok(!redacted.includes('hunter2'));
  assert.ok(!redacted.includes('raw999'));
  assert.ok(!redacted.includes(secretSk));
  assert.match(redacted, /http:\/\/\*\*\*@127\.0\.0\.1:7890/);

  // 2. 3 世代日志轮转断言
  const logFile = path.join(dir, 'logs', 'rotate.log');
  const logger = createRollingLogger(logFile, { maxBytes: 1024, maxFiles: 3 });
  for (let i = 0; i < 40; i++) {
    logger.write('INFO', `line-${String(i).padStart(2, '0')} ${'X'.repeat(60)} Bearer hidden-${i}`);
  }
  logger.close();
  const activeLog = await fs.readFile(logFile, 'utf8');
  const rot1 = await fs.readFile(`${logFile}.1`, 'utf8');
  const rot2 = await fs.readFile(`${logFile}.2`, 'utf8');
  assert.match(activeLog, /line-39/);
  assert.ok(!activeLog.includes('hidden-39'));
  assert.ok(rot1.length > 0 && rot2.length > 0);

  // 3. 滑动窗口重启预算（60s 内最多 3 次）
  const budget = new CoreRestartBudget(3, 60_000);
  assert.equal(budget.record(1_000).allowed, true);
  assert.equal(budget.record(2_000).allowed, true);
  assert.equal(budget.record(3_000).allowed, true);
  assert.equal(budget.record(4_000).allowed, false);
  assert.equal(budget.canRestart(62_000), true);

  // 4. 真实 Core 监督子进程：意外崩溃自动重启并重新下发动态工作区，超限后受控退出
  const bootCounterFile = path.join(dir, 'boots.txt');
  const dynamicDir = path.join(dir, 'dyn-ws');
  await fs.mkdir(dynamicDir, { recursive: true });
  const mockCore = path.join(dir, 'mock-core.mjs');
  await fs.writeFile(
    mockCore,
    `import fs from 'node:fs';
import http from 'node:http';
const bootNum = (fs.existsSync(${JSON.stringify(bootCounterFile)})
  ? fs.readFileSync(${JSON.stringify(bootCounterFile)}, 'utf8').split(/\\r?\\n/).filter(Boolean).length
  : 0) + 1;
fs.appendFileSync(${JSON.stringify(bootCounterFile)}, bootNum + '\\n');
const dynamicGranted = [];
process.on('message', (msg) => {
  if (msg === 'shutdown') {
    server.close(() => process.exit(0));
  } else if (msg && msg.type === 'register-workspace') {
    dynamicGranted.push(msg.path);
    process.send({ type: 'workspace-result', id: msg.id, path: msg.path });
  }
});
const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ bootNum, dynamicGranted }));
    return;
  }
  if (req.url === '/crash') {
    console.error('fatal error with Bearer leak-token-abc');
    res.writeHead(200).end('crashing');
    setTimeout(() => process.exit(1), 20);
    return;
  }
  res.writeHead(404).end();
});
server.listen(0, '127.0.0.1', () => {
  process.send({ type: 'ready', port: server.address().port });
});
`,
    'utf8',
  );

  const supLog = createRollingLogger(path.join(dir, 'logs', 'supervisor.log'));
  let finalExitCalled = false;
  const sup = await startCoreSupervisor({
    coreEntryPath: mockCore,
    env: { ...process.env },
    trustedRoots: [],
    rollingLog: supLog,
    maxRestartsInWindow: 2,
    restartWindowMs: 30_000,
    onResolveCredential: async () => null,
    onEraseManagedCredential: async () => false,
    onFinalExit: () => {
      finalExitCalled = true;
    },
  });

  await sup.registerWorkspace(dynamicDir);
  const firstHealth = await (await fetch(sup.origin + '/health')).json();
  assert.equal(firstHealth.bootNum, 1);

  // 触发首次崩溃（预算 1/2 -> 自动拉起并恢复动态工作区）
  await fetch(sup.origin + '/crash');
  for (let i = 0; i < 40 && sup.restartCount < 1; i++) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(sup.restartCount, 1);
  const secondHealth = await (await fetch(sup.origin + '/health')).json();
  assert.equal(secondHealth.bootNum, 2);
  assert.ok(secondHealth.dynamicGranted.includes(dynamicDir));

  // 触发第 2 次崩溃（预算 2/2 -> 再自愈）
  await fetch(sup.origin + '/crash');
  for (let i = 0; i < 40 && sup.restartCount < 2; i++) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(sup.restartCount, 2);

  // 触发第 3 次崩溃（超出 2 次上限 -> 不再重启，关闭并落库错误日志）
  await fetch(sup.origin + '/crash');
  await sup.exited;
  assert.equal(finalExitCalled, true);

  const supText = await fs.readFile(path.join(dir, 'logs', 'supervisor.log'), 'utf8');
  assert.match(supText, /restart budget exhausted/);
  assert.ok(!supText.includes('leak-token-abc'));
});
