import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { phase3WindowFixture } from './phase3-window-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';

const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

test(
  '017 正式 Electron 窗口：/ 模板、@symbol 符号选区、@git:unstaged 脱敏注入、三文件原子变更集审批与节点 Rewind 撤回',
  { skip: process.platform !== 'win32', timeout: 240000 },
  async (t) => {
    const { dir, workspace, config } = await phase3WindowFixture(t, '017-context-changeset');

    await mkdir(path.join(workspace, 'src'), { recursive: true });
    const mathInit = [
      'export function computeScore(a: number, b: number): number {',
      '  return a + b;',
      '}',
      '',
    ].join('\n');
    const utilInit = 'export const versionTag = "1.0";\n';
    await writeFile(path.join(workspace, 'src/math.ts'), mathInit);
    await writeFile(path.join(workspace, 'src/util.ts'), utilInit);
    const git = (...args) =>
      execFileSync('git', args, { cwd: workspace, stdio: 'pipe', windowsHide: true });
    git('init', '-b', 'main');
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    git('add', '.');
    git('commit', '-m', 'init');

    // 添加未暂存改动以供 @git:unstaged 验证
    const utilDirty = 'export const versionTag = "1.1-unstaged";\n';
    await writeFile(path.join(workspace, 'src/util.ts'), utilDirty);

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

      if (last.role !== 'tool' && String(last.content).includes('TRIGGER_CHANGESET')) {
        const edits = [
          { file: 'src/math.ts', replacement: mathInit + '// patched\n', expectedHash: sha256(mathInit) },
          { file: 'src/util.ts', replacement: 'export const versionTag = "2.0-atomic";\n', expectedHash: sha256(utilDirty) },
          { file: 'src/created.ts', replacement: 'export const createdByChangeset = true;\n', expectedHash: null },
        ];
        res.end(
          frame(
            {
              tool_calls: [
                {
                  index: 0,
                  id: 'cs_win_1',
                  function: {
                    name: 'propose_changeset',
                    arguments: JSON.stringify({ summary: '窗口三文件原子升级', edits }),
                  },
                },
              ],
            },
            'tool_calls',
          ) + 'data: [DONE]\n\n',
        );
        return;
      }

      if (last.role === 'tool') {
        res.end(frame({ content: 'CHANGESET_APPLIED_OK' }, 'stop') + 'data: [DONE]\n\n');
        return;
      }

      res.end(frame({ content: 'ROUND_1_OK' }, 'stop') + 'data: [DONE]\n\n');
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
          id: 'ctx-017',
          name: 'Context 017 Fixture',
          protocol: 'openai-chat',
          baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
          credentialRef: '017-ref',
          enabled: true,
          priority: 1,
          supportedModels: ['gpt-6-astra'],
          timeouts: { ttftTimeoutMs: 10000, idleChunkTimeoutMs: 20000, totalTimeoutMs: 30000 },
        },
      ],
      policy: {
        mode: 'failover',
        primaryChannelId: 'ctx-017',
        failoverQueue: ['ctx-017'],
        retryOnStatusCodes: [503],
        maxAttempts: 1,
        circuitBreaker: { cooldownMs: 100, failureThreshold: 2, halfOpenMaxCalls: 1 },
      },
    });

    const { pids } = await runTestElectron(dir, 'phase4-017', 'CONTEXT_CHANGESET_WINDOW_PASS');

    // 核对第一轮实际发往上游的内容同时包含 @symbol 行级片段与 @git:unstaged Diff
    assert.equal(upstreamRequests.length, 3);
    const round1Content = String(upstreamRequests[0].messages[0].content);
    assert.match(round1Content, /computeScore\(a: number, b: number\)/);
    assert.match(round1Content, /1\.1-unstaged/);

    // 核对窗口中执行 Rewind 撤回后，三个文件已全部还原至第一轮结束时的磁盘原貌！
    assert.equal(await readFile(path.join(workspace, 'src/math.ts'), 'utf8'), mathInit);
    assert.equal(await readFile(path.join(workspace, 'src/util.ts'), 'utf8'), utilDirty);
    await assert.rejects(access(path.join(workspace, 'src/created.ts')));

    t.diagnostic('017 正式窗口验收通过 · 上游实收 3 次 · 退出 PID ' + pids.join(', '));
  },
);
