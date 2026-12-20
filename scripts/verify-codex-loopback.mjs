import { frames } from './verify-codex-loopback-frames.mjs';
// Windows 回环兼容性验收。参数只接受正式二进制和编译后的引擎入口。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isIsolatedFromRealProfile, resolveTestRoot } from './portable-paths.mjs';

const [binary, entry = fileURLToPath(new URL('../packages/core/dist/engine-session.js', import.meta.url))] =
  process.argv.slice(2);
assert.ok(
  process.platform === 'win32' &&
    binary &&
    isAbsolute(binary) &&
    basename(binary).toLowerCase() === 'codex.exe',
  '用法：node scripts/verify-codex-loopback.mjs <官方 codex.exe 的绝对路径> [engine-session.js]',
);
const parent = resolveTestRoot('isolated-runs');
await mkdir(parent, { recursive: true });
const home = await mkdtemp(join(parent, '010-loopback-'));
const canonicalParent = await realpath(parent);
const physicalHome = await realpath(home);
const relativeHome = relative(canonicalParent, physicalHome);
assert.ok(isIsolatedFromRealProfile(canonicalParent), 'isolated-runs parent must be isolated from host home');
assert.match(relativeHome, /^010-loopback-[A-Za-z0-9]+$/);
const cwd = join(home, 'workspace');
const testHome = {
  HOME: home,
  USERPROFILE: home,
  APPDATA: join(home, 'AppData/Roaming'),
  LOCALAPPDATA: join(home, 'AppData/Local'),
  CODEX_HOME: join(home, '.codex'),
  XDG_CONFIG_HOME: join(home, '.config'),
  TEMP: join(home, 'tmp'),
  TMP: join(home, 'tmp'),
};
// 只给本次验收及子进程一个空身份，避免模型、代理及认证环境从启动终端流入。
const inherited = new Set([
  'systemroot',
  'windir',
  'path',
  'programfiles',
  'programfiles(x86)',
  'systemdrive',
  'comspec',
  'pathext',
  'processor_architecture',
  'number_of_processors',
  'lang',
]);
for (const key of Object.keys(process.env)) if (!inherited.has(key.toLowerCase())) delete process.env[key];
for (const [key, value] of Object.entries(testHome)) {
  await mkdir(value, { recursive: true });
  process.env[key] = value;
}
await mkdir(cwd);
const exe = await realpath(binary);
const config = { executable: exe, model: 'porta-loopback-model' };
const tag = randomUUID().replaceAll('-', '');
const prompt = 'Reply only with the fixture response for this local transport check. Probe ' + tag;
const marker = 'PORTA_LOOPBACK_' + tag;
const requests = [],
  pids = new Set(),
  rpcMethods = [],
  events = new Set(),
  errors = [];
const closed = [];
let mockError;
const approvalPrompt = 'Request the one registered local check for ' + tag;
const callId = 'call_' + tag;
const checker = join(home, 'approval-canary.cjs');
const shellCommand = (program, args) => {
  const q = (value) => (value.includes(' ') ? '"' + value + '"' : value);
  return (program.includes(' ') ? '& ' : '') + [program, ...args].map(q).join(' ');
};
const decisions = [],
  replies = new Map();
let scenario,
  proposalSent = false,
  toolReported = false;
let activePid;

// 只查询本次官方进程及其子孙。命令行、环境和无关进程不会写入记录。
function captureChildren(rootPid) {
  assert.ok(Number.isSafeInteger(rootPid) && rootPid > 0);
  const commands = [
    "$ErrorActionPreference = 'Stop'",
    '$queue = [Collections.Generic.Queue[int]]::new()',
    '$found = [Collections.Generic.HashSet[int]]::new()',
    '$queue.Enqueue(' + rootPid + ')',
    'while ($queue.Count) {',
    '  $parentId = $queue.Dequeue()',
    '  foreach ($proc in @(Get-CimInstance Win32_Process -Filter ("ParentProcessId=" + $parentId))) {',
    '    if ($found.Add([int]$proc.ProcessId)) { $queue.Enqueue([int]$proc.ProcessId) }',
    '  }',
    '}',
    'ConvertTo-Json -Compress -InputObject @($found | ForEach-Object { [int]$_ })',
  ];
  const child = spawnSync(
    join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', commands.join('\n')],
    { encoding: 'utf8', cwd, windowsHide: true, timeout: 12000 },
  );
  assert.equal(child.status, 0, '本次 PID 的 Windows 进程树核查失败');
  for (const pid of JSON.parse(child.stdout)) pids.add(pid);
}

const server = createServer(async (req, res) => {
  try {
    assert.equal(req.socket.remoteAddress, '127.0.0.1');
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/responses');
    const buffers = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      assert.ok(size < 2_000_000);
      buffers.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(buffers));
    assert.equal(body.model, config.model);
    assert.equal(body.stream, true);
    assert.ok(
      JSON.stringify(body.input).includes(scenario ? approvalPrompt : prompt),
      '真实请求没有携带本次提示',
    );
    // 未配置上游凭据。任何鉴权头均视为隔离失败，并在发送正文前终止。
    assert.ok(!req.headers.authorization);
    captureChildren(activePid);
    requests.push({
      method: req.method,
      path: req.url,
      model: body.model,
      scenario: scenario?.name ?? 'text',
    });
    let tool;
    if (scenario && !proposalSent) {
      const available = body.tools.flatMap((t) =>
        t.type === 'namespace' ? t.tools.map((x) => ({ ...x, namespace: t.name })) : [t],
      );
      tool = available.find((t) => t.name === 'exec_command' && t.type === 'function');
      assert.ok(tool, '当前官方工具目录：' + available.map((t) => t.type + '/' + t.name).join(','));
      proposalSent = true;
    } else if (scenario) {
      const result = body.input.find((i) => i.call_id === callId && i.type === 'function_call_output');
      assert.ok(result, '缺少官方客户端的已登记检查结果');
      const resultText = JSON.stringify(result.output);
      if (scenario.name === 'accept-registered') {
        assert.ok(
          resultText.includes(process.version),
          '官方检查未返回已登记 Node 的版本；' + resultText.slice(0, 300),
        );
      } else
        assert.ok(/declin|denied|reject|refus|not approved/i.test(resultText), '官方客户端没有报告已拒绝');
      toolReported = true;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.end(
      frames({
        tool,
        checkCommand: scenario?.command,
        cwd,
        tag,
        number: requests.length,
        model: config.model,
        marker,
        callId,
      }),
    );
  } catch (e) {
    mockError ||= e;
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end('{"error":{"message":"loopback fixture refused request"}}');
  }
});
server.on('upgrade', (_req, socket) => socket.destroy());

function trace(rpc, name) {
  const pid = rpc.child.pid;
  assert.ok(Number.isSafeInteger(pid));
  pids.add(pid);
  rpc.child.once('close', () => closed.push(pid));
  // 只旁观真实进出帧，写入与解析一律沿用产物。
  const write = rpc.write.bind(rpc),
    receive = rpc.receive.bind(rpc);
  rpc.write = (data) => {
    if (data.method) rpcMethods.push({ process: name, method: data.method });
    if (scenario && data.result?.decision) replies.set(name + '/' + data.id, data.result.decision);
    return write(data);
  };
  rpc.receive = (data) => {
    if (data.method) events.add(data.method);
    if (data.error)
      errors.push({ code: data.error.code, message: String(data.error.message).slice(0, 180) });
    return receive(data);
  };
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    if (e.code === 'ESRCH') return false;
    throw e;
  }
}

let passed = false;
try {
  await new Promise((ok, bad) => {
    server.once('error', bad);
    server.listen(0, '127.0.0.1', ok);
  });
  const base = 'http://127.0.0.1:' + server.address().port + '/v1';
  await writeFile(
    join(testHome.CODEX_HOME, 'config.toml'),
    [
      'model = "' + config.model + '"',
      'model_provider = "porta_loopback"',
      'check_for_update_on_startup = false',
      'web_search = "disabled"',
      '[analytics]',
      'enabled = false',
      '[feedback]',
      'enabled = false',
      '[model_providers.porta_loopback]',
      'name = "Porta local compatibility test"',
      'base_url = "' + base + '"',
      'wire_api = "responses"',
      'requires_openai_auth = false',
      'supports_websockets = false',
      'request_max_retries = 0',
      'stream_max_retries = 0',
      '',
    ].join('\n'),
  );
  const version = spawnSync(exe, ['--version'], {
    encoding: 'utf8',
    cwd,
    windowsHide: true,
    timeout: 10000,
  });
  assert.equal(version.status, 0);
  assert.equal(version.stdout.trim(), 'codex-cli 0.153.4');
  pids.add(version.pid);
  const sessionFile = await realpath(resolve(entry));
  const { EngineTurn, identify } = await import(pathToFileURL(sessionFile));
  const { EngineRpc } = await import(pathToFileURL(join(dirname(sessionFile), 'engine-rpc.js')));
  const probe = new EngineRpc(config, cwd);
  let identity;
  try {
    trace(probe, 'billing');
    identity = await identify(probe, config, cwd);
    captureChildren(probe.child.pid);
    assert.equal(identity.version, '0.153.4');
    assert.match(identity.billingLabel, /porta_loopback/);
  } finally {
    await probe.close();
  }
  const engine = new EngineTurn(config, cwd);
  let answer = '',
    dispatched = 0,
    binding;
  trace(engine.rpc, 'turn');
  activePid = engine.rpc.child.pid;
  try {
    await engine.perform(
      { fingerprint: identity.billingFingerprint, text: prompt },
      {
        beforeDispatch() {
          dispatched++;
        },
        onBinding(id) {
          binding = id;
        },
        delta(kind, text) {
          assert.equal(kind, 'text');
          answer += text;
        },
      },
      AbortSignal.timeout(60000),
    );
  } finally {
    await engine.rpc.close();
  }
  if (mockError) throw mockError;
  assert.equal(dispatched, 1);
  assert.ok(binding && engine.turn);
  assert.equal(answer, marker);
  assert.equal(requests.length, 1);
  assert.deepEqual(await readdir(cwd), [], '纯文本回合意外写入了工作区');
  assert.ok(events.has('turn/completed') && events.has('item/agentMessage/delta'));
  assert.deepEqual(
    rpcMethods.filter((r) => r.process === 'turn').map((r) => r.method),
    ['initialize', 'initialized', 'account/read', 'config/read', 'thread/start', 'turn/start'],
  );
  const { reviewEngineItem } = await import(
    pathToFileURL(join(dirname(sessionFile), 'engine-approvals.js'))
  );
  const { createRequire } = await import('node:module');
  const req = createRequire(sessionFile);
  const { CapabilityBus } = await import(pathToFileURL(req.resolve('@hlhaya-porta/capability-bus')));
  await writeFile(
    checker,
    "require('node:fs').writeFileSync('approval-canary.txt','executed',{flag:'wx'});",
  );
  const versionCommand = shellCommand(process.execPath, ['--version']);
  const canaryCommand = shellCommand(process.execPath, [checker]);
  const bus = await CapabilityBus.open(cwd, join(home, 'blobs'), [
    { id: 'report-version', label: 'Node 版本', program: process.execPath, args: ['--version'] },
  ]);
  const results = [];
  for (const test of [
    { name: 'deny-unregistered', command: canaryCommand, registered: false, allow: false },
    { name: 'deny-registered', command: versionCommand, registered: true, allow: false },
    { name: 'accept-registered', command: versionCommand, registered: true, allow: true },
  ]) {
    scenario = test;
    proposalSent = false;
    toolReported = false;
    const run = new EngineTurn(config, cwd);
    trace(run.rpc, test.name);
    activePid = run.rpc.child.pid;
    let text = '',
      counts = 0;
    try {
      await run.perform(
        { fingerprint: identity.billingFingerprint, text: approvalPrompt },
        {
          beforeDispatch() {},
          async authorize(event, item) {
            counts++;
            const proof = await reviewEngineItem(bus, event, item);
            const current = !!proof && (await proof.verify());
            decisions.push({
              scenario: test.name,
              id: event.id,
              method: event.method,
              kind: proof?.info.kind,
              current,
              paramKeys: Object.keys(event.params).sort(),
              itemKeys: Object.keys(item ?? {}).sort(),
              itemType: item?.type,
              command: event.params.command,
              requestedKind: event.params.kind,
              amendments: event.params.proposedExecpolicyAmendment,
              decisions: event.params.availableDecisions,
              commandActions: event.params.commandActions,
              itemCommand: item?.command,
              relativeCwd: relative(cwd, event.params.cwd ?? cwd),
              directMatch: !!bus.approvedCommand(event.params.command),
              program: process.execPath,
              systemRoot: process.env.SystemRoot,
              rootMatches: resolve(event.params.cwd ?? cwd) === bus.workspace.root,
            });
            return (
              test.allow &&
              current &&
              proof.info.kind === 'shell-exec' &&
              proof.info.payload.program === process.execPath &&
              JSON.stringify(proof.info.payload.args) === JSON.stringify(['--version']) &&
              proof.info.payload.cwd === cwd
            );
          },
          delta(kind, value) {
            assert.equal(kind, 'text');
            text += value;
          },
        },
        AbortSignal.timeout(60000),
      );
    } finally {
      await run.rpc.close();
    }
    if (mockError) throw mockError;
    const decision = decisions.at(-1);
    assert.equal(counts, 1);
    assert.equal(decision.method, 'item/commandExecution/requestApproval');
    assert.equal(decision.kind, test.registered ? 'shell-exec' : undefined);
    assert.equal(decision.current, test.registered);
    const recorded = replies.get(test.name + '/' + decision.id);
    assert.equal(recorded, test.allow ? 'accept' : 'decline');
    assert.equal(toolReported, true);
    assert.equal(text, marker);
    assert.deepEqual(await readdir(cwd), [], '审批用例意外修改工作区');
    results.push({
      scenario: test.name,
      method: decision.method,
      decision: recorded,
      toolResult: test.allow ? 'verified-node-version' : 'denied',
      filesWritten: 0,
    });
  }
  assert.equal(requests.length, 7);
  for (let i = 0; i < 100 && [...pids].some(alive); i++) await delay(50);
  const remaining = [...pids].filter(alive);
  assert.deepEqual(remaining, []);
  assert.equal(closed.length, 5);
  console.log(
    JSON.stringify({
      version: identity.version,
      billing: identity.billingLabel,
      requests,
      rpcMethods,
      responseDelta: true,
      completed: true,
      threadBound: true,
      workspaceWrites: 0,
      approval: results,
      pids: [...pids],
      remaining,
      usage: engine.usage,
    }),
  );
  passed = true;
} catch (e) {
  console.error(
    JSON.stringify({
      rpcMethods,
      events: [...events],
      requests,
      errors,
      decisions,
      proposalSent,
      toolReported,
      fixtureError: mockError?.message,
      remaining: [...pids].filter(alive),
    }),
  );
  throw e;
} finally {
  if (server.listening) {
    const done = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await done;
  }
  if (![...pids].some(alive)) {
    const target = await realpath(home);
    if (target === physicalHome && target.startsWith(canonicalParent + sep))
      await rm(target, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  } else if (!passed) console.error('进程尚存活，已保留本次隔离目录。');
}
