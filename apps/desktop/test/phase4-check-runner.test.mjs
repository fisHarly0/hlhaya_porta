import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { phase3WindowFixture } from './phase3-window-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';

const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test(
  '018 正式 Electron 窗口：验证台登记受控检查、流式输出与手动中止零孤儿进程、报错芯片跳行及一键送入对话修复闭环',
  { skip: process.platform !== 'win32', timeout: 240000 },
  async (t) => {
    const { dir, workspace, config } = await phase3WindowFixture(t, '018-check-runner');

    await mkdir(path.join(workspace, 'src'), { recursive: true });
    await mkdir(path.join(workspace, 'scripts'), { recursive: true });

    const brokenCalc = [
      'export function multiply(a: number, b: number): number {',
      '  return a * b;',
      '}',
      '',
      '// 第 6 行故意置为 true 触发检查报错',
      'export const BROKEN_FLAG = true;',
      '',
      'export const VERSION = 1;',
      '',
    ].join('\n');

    const fixedCalc = brokenCalc.replace('export const BROKEN_FLAG = true;', 'export const BROKEN_FLAG = false;');
    await writeFile(path.join(workspace, 'src/calc.ts'), brokenCalc);

    const slowPidFile = path.join(dir, 'slow-child-pid.txt');
    await writeFile(
      path.join(workspace, 'scripts/slow-stream.mjs'),
      [
        'import { writeFileSync } from "node:fs";',
        `writeFileSync(${JSON.stringify(slowPidFile)}, String(process.pid));`,
        'console.log("\\x1b[33mSTREAM_TICK_1\\x1b[0m");',
        'setInterval(() => { console.log("STREAM_TICK_MORE"); }, 300);',
      ].join('\n'),
    );

    await writeFile(
      path.join(workspace, 'scripts/verify-calc.mjs'),
      [
        'import { readFileSync } from "node:fs";',
        'const src = readFileSync("src/calc.ts", "utf8");',
        'if (src.includes("BROKEN_FLAG = true")) {',
        '  console.error("\\x1b[31msrc/calc.ts(6,14): error TS2322: BROKEN_FLAG must be false\\x1b[0m");',
        '  process.exit(2);',
        '}',
        'console.log("BUILD_CLEAN_OK");',
      ].join('\n'),
    );

    const git = (...args) =>
      execFileSync('git', args, { cwd: workspace, stdio: 'pipe', windowsHide: true });
    git('init', '-b', 'main');
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    git('add', '.');
    git('commit', '-m', 'init');

    await writeFile(
      path.join(dir, 'check-runner-meta.json'),
      JSON.stringify({ nodePath: process.execPath, workspace }),
    );

    const upstreamRequests = [];
    const server = createServer(async (req, res) => {
      assert.equal(req.headers.authorization, 'Bearer fixture-local');
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      upstreamRequests.push(body);
      const last = body.messages.at(-1);

      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const frame = (delta, reason = null) =>
        'data: ' + JSON.stringify({ choices: [{ delta, finish_reason: reason }] }) + '\n\n';

      if (last.role !== 'tool') {
        res.end(
          frame(
            {
              tool_calls: [
                {
                  index: 0,
                  id: 'fix_calc_1',
                  function: {
                    name: 'propose_file',
                    arguments: JSON.stringify({
                      file: 'src/calc.ts',
                      replacement: fixedCalc,
                      expectedHash: sha256(brokenCalc),
                    }),
                  },
                },
              ],
            },
            'tool_calls',
          ) + 'data: [DONE]\n\n',
        );
        return;
      }

      res.end(frame({ content: 'CHECK_FIX_APPLIED' }, 'stop') + 'data: [DONE]\n\n');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    });

    await config({
      trustedRoots: [workspace],
      channels: [
        {
          id: 'chk-018',
          name: 'Check 018 Fixture',
          protocol: 'openai-chat',
          baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
          credentialRef: '018-ref',
          enabled: true,
          priority: 1,
          supportedModels: ['gpt-6-astra'],
          timeouts: { ttftTimeoutMs: 10000, idleChunkTimeoutMs: 20000, totalTimeoutMs: 30000 },
        },
      ],
      policy: {
        mode: 'failover',
        primaryChannelId: 'chk-018',
        failoverQueue: ['chk-018'],
        retryOnStatusCodes: [503],
        maxAttempts: 1,
        circuitBreaker: { cooldownMs: 100, failureThreshold: 2, halfOpenMaxCalls: 1 },
      },
    });

    const { pids } = await runTestElectron(dir, 'phase4-018', 'CHECK_RUNNER_WINDOW_PASS');

    // 验证被手动中止的长耗时检查子进程已 100% 退出，零孤儿残留
    const spawnedSlowPid = Number((await readFile(slowPidFile, 'utf8')).trim());
    assert.ok(spawnedSlowPid > 0);
    assert.equal(isPidAlive(spawnedSlowPid), false, '手动中止的检查子进程不得残留');

    // 验证一键送入对话时，模拟上游实收了报错摘要与 src/calc.ts 的受控选区原文
    assert.equal(upstreamRequests.length, 2);
    const sentPrompt = String(upstreamRequests[0].messages[0].content);
    assert.match(sentPrompt, /TS2322/);
    assert.match(sentPrompt, /BROKEN_FLAG = true/);
    assert.equal(await readFile(path.join(workspace, 'src/calc.ts'), 'utf8'), fixedCalc);

    t.diagnostic('018 正式窗口验收通过 · 中止子进程 PID ' + spawnedSlowPid + ' 已退出 · 窗口 PID ' + pids.join(', '));
  },
);
