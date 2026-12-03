import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyExited } from './process-check.mjs';

async function repository(root) {
  await fs.mkdir(root);
  const git = (args, input) =>
    execFileSync('git', args, { cwd: root, input, stdio: 'pipe', windowsHide: true });
  git(['init', '-b', 'main']);
  let history = '';
  for (let i = 0; i < 52; i++) {
    const blob = 'stable context\nMARKER_' + i + '\nstable end\n',
      msg = 'commit-' + i;
    history +=
      'commit refs/heads/main\ncommitter Fixture <fixture@example.invalid> ' +
      (1700000000 + i) +
      ' +0000\ndata ' +
      msg.length +
      '\n' +
      msg +
      '\nM 100644 inline history.txt\ndata ' +
      blob.length +
      '\n' +
      blob +
      '\n';
    if (i === 51) history += 'M 100644 inline binary.bin\ndata 3\n\x00\x01\xff\n';
  }
  git(['fast-import', '--quiet'], Buffer.from(history + 'done\n', 'latin1'));
  git(['read-tree', 'HEAD']);
  git(['checkout-index', '--all']);
  await fs.writeFile(path.join(root, 'review.txt'), 'one');
}
test(
  '正式六分区 Electron：重订、分叉、队列、双审批与 Git 分页',
  { skip: process.platform !== 'win32', timeout: 360000 },
  async (t) => {
    const base = process.env.HLHAYA_PORTA_TEST_ROOT ?? 'F:/dev/cache/hlhaya_porta/tests';
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, 'workbench-'));
    const root = path.join(dir, 'repo');
    t.after(() => fs.rm(dir, { force: true, recursive: true, maxRetries: 8, retryDelay: 200 }));
    await repository(root);
    await fs.mkdir(path.join(dir, 'electron-user'));
    const hash = (s) => createHash('sha256').update(s).digest('hex');
    const requests = [],
      failures = [];
    const server = createServer(async (req, res) => {
      try {
        assert.equal(req.headers.authorization, 'Bearer fixture-local');
        let body = '';
        for await (const chunk of req) body += chunk;
        const messages = JSON.parse(body).messages,
          last = messages.at(-1);
        const value = last.content;
        requests.push(last.role === 'tool' ? last.tool_call_id : value);
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const frame = (delta, reason = null) =>
          'data: ' + JSON.stringify({ choices: [{ delta, finish_reason: reason }] }) + '\n\n';
        const end = (content) => res.end(frame({ content }, 'stop') + 'data: [DONE]\n\n');
        const tool = (id, name, args) =>
          res.end(
            frame(
              { tool_calls: [{ index: 0, id, function: { name, arguments: JSON.stringify(args) } }] },
              'tool_calls',
            ) + 'data: [DONE]\n\n',
          );
        if (value === 'file-case' || value === 'conflict-case') {
          tool(value, 'propose_file', {
            file: 'review.txt',
            replacement: value === 'file-case' ? 'two' : 'three',
            expectedHash: hash(value === 'file-case' ? 'one' : 'two'),
          });
        } else if (value === 'command-case') tool(value, 'propose_check', { profileId: 'counter' });
        else if (value === 'priority-note') {
          assert.ok(messages.some((m) => m.role === 'tool' && m.tool_call_id === 'file-case'));
          end('PRIORITY_APPLIED');
        } else if (last.role === 'tool') {
          if (last.tool_call_id === 'conflict-case') {
            assert.match(value, /PREIMAGE_CONFLICT/);
            end('CONFLICT_PROTECTED');
          } else if (last.tool_call_id === 'command-case') {
            end('COMMAND_APPLIED');
          } else throw new Error('Unexpected tool result');
        } else if (value === 'stream-case') {
          res.write(frame({ content: 'STREAM_FIRST' }));
          const timer = setInterval(async () => {
            try {
              await fs.access(path.join(dir, 'release-stream'));
              clearInterval(timer);
              end('STREAM_LAST');
            } catch {}
          }, 40);
          res.on('close', () => clearInterval(timer));
        } else if (value === 'park-case' || value === 'destroy-case')
          res.write(frame({ content: value === 'park-case' ? 'PARKED' : 'DESTROY_PARK' }));
        else if (value === 'normal-after') end('NORMAL_AFTER');
        else if (value === 'hold-me') end('HELD_SENT');
        else if (value === 'fresh-case') end('FRESH_DONE');
        else throw new Error('Unexpected upstream request');
      } catch (e) {
        failures.push(e.message);
        res.destroy();
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    });
    // 宿主登记的固定命令追加一个字符，便于直接检查重复批准是否启动了第二次进程。
    await fs.writeFile(path.join(dir, 'counter.cjs'), "require('node:fs').appendFileSync('count.txt','1')");
    await fs.writeFile(
      path.join(dir, 'config.json'),
      JSON.stringify({
        trustedRoots: [],
        checkProfiles: [
          {
            id: 'counter',
            label: '检查次数',
            program: process.execPath,
            args: [path.join(dir, 'counter.cjs')],
          },
        ],
        channels: [
          {
            id: 'test',
            name: 'fixture',
            protocol: 'openai-chat',
            baseUrl: 'http://127.0.0.1:' + server.address().port,
            credentialRef: '003-ref',
            enabled: true,
            priority: 1,
            timeouts: { ttftTimeoutMs: 20000, idleChunkTimeoutMs: 90000, totalTimeoutMs: 120000 },
          },
        ],
        policy: {
          mode: 'failover',
          primaryChannelId: 'test',
          failoverQueue: ['test'],
          maxAttempts: 1,
          retryOnStatusCodes: [],
          circuitBreaker: { failureThreshold: 2, cooldownMs: 100, halfOpenMaxCalls: 1 },
        },
      }),
    );
    const exe = execFileSync(
      path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        fileURLToPath(new URL('../../../scripts/prepare-electron.ps1', import.meta.url)),
      ],
      { encoding: 'utf8', windowsHide: true },
    ).trim();
    const env = {
      ...process.env,
      PORTA_FIXTURE_DIR: dir,
      PORTA_INTEGRATION: '1',
      PORTA_SHELL_ENTRY: await fs.realpath(fileURLToPath(new URL('../dist/main.js', import.meta.url))),
    };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    const child = spawn(exe, [fileURLToPath(new URL('./electron-runner.mjs', import.meta.url))], {
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '',
      err = '';
    child.stdout.on('data', (c) => (out += c));
    child.stderr.on('data', (c) => (err += c));
    const timer = setTimeout(() => child.kill(), 300000);
    try {
      const [code] = await once(child, 'exit');
      assert.deepEqual(failures, []);
      assert.ok(
        code === 0 && out.includes('WORKBENCH_E2E_OK'),
        'Electron exit ' + code + ' ' + (out + err).slice(-3500),
      );
    } finally {
      clearTimeout(timer);
    }
    t.diagnostic('本次已退出的 PID ' + (await verifyExited(out)).join(', '));
    assert.deepEqual(requests, [
      'stream-case',
      'file-case',
      'priority-note',
      'normal-after',
      'conflict-case',
      'conflict-case',
      'command-case',
      'command-case',
      'park-case',
      'fresh-case',
      'hold-me',
      'destroy-case',
    ]);
    t.diagnostic(
      '正式页面 · 52 个 Git 提交 · 12 次模拟上游 POST · 文件哈希冲突保留外部修改 · 批准重发后命令计数 1 · 本次进程残留 0',
    );
  },
);
