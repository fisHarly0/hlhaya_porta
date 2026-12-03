import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { git, sha } from './file-fixture.mjs';

export const contractDir = 'packages/contracts/src',
  webDir = 'apps/web/src';
export const protectedFile = contractDir + '/relay.ts',
  contract = 'contract.txt';
const targets = ['engineering-write', 'engineering-review', 'ui-write', 'ui-review'];
export const checkId = 'verify-team';

export async function teamFixture(t, dir) {
  const engineering = path.join(dir, 'engineering'),
    ui = path.join(dir, 'ui');
  await fs.mkdir(path.join(engineering, contractDir), { recursive: true });
  await fs.mkdir(path.join(engineering, webDir), { recursive: true });
  git(engineering, 'init', '-b', 'main');
  git(engineering, 'config', 'user.name', 'Fixture');
  git(engineering, 'config', 'user.email', 'fixture@example.invalid');
  for (const [file, contents] of [
    [contract, 'contract version pinned\n'],
    [protectedFile, 'export const untouched = true;\n'],
    [webDir + '/entry.ts', 'export {};\n'],
    ['.gitattributes', '* -text\n'],
  ]) {
    await fs.writeFile(path.join(engineering, file), contents);
  }
  git(engineering, 'add', '.');
  git(engineering, 'commit', '-m', 'Common team baseline');
  git(engineering, 'worktree', 'add', '-b', 'ui', ui, 'HEAD');

  const log = path.join(dir, 'team-posts.log'),
    events = [],
    errors = [];
  await fs.writeFile(log, '');
  const roots = { engineering, ui };
  const upstream = createServer(async (req, res) => {
    try {
      assert.equal(req.method, 'POST');
      assert.equal(req.headers.authorization, 'Bearer team-fixture-token');
      let body = '';
      for await (const part of req) body += part;
      const request = JSON.parse(body),
        model = request.model;
      assert.ok(targets.includes(model), model);
      const prompt = JSON.stringify(request.messages);
      const phase = ['out-of-scope', 'revision-one', 'revision-two'].find((s) => prompt.includes(s));
      assert.ok(phase, '未识别的真实任务说明 ' + prompt.slice(0, 250));
      events.push({ model, phase });
      await fs.appendFile(log, JSON.stringify({ model, phase }) + '\n');
      // Keep revision 1 calls in flight until the real window publishes and acknowledges revision 2.
      if (phase === 'revision-one' && model.endsWith('-write')) {
        let released = false;
        for (let i = 0; i < 900 && !res.destroyed; i++) {
          if (
            await fs.access(path.join(dir, 'release-revision-one')).then(
              () => true,
              () => false,
            )
          ) {
            released = true;
            break;
          }
          await delay(50);
        }
        if (res.destroyed) return;
        assert.ok(released, '界面未放行在途请求');
      }
      let answer;
      if (model.endsWith('-review')) {
        assert.ok(!request.tools?.length);
        answer = { verdict: 'pass', reason: '已核对登记检查' };
      } else {
        const role = model.split('-')[0];
        const file =
          phase === 'out-of-scope' && role === 'ui'
            ? protectedFile
            : (role === 'engineering' ? contractDir : webDir) + '/deliver.ts';
        const previous = await fs
          .readFile(path.join(roots[role], file))
          .catch((e) => (e.code === 'ENOENT' ? null : Promise.reject(e)));
        answer = {
          relativePath: file,
          expectedSha256: previous === null ? null : sha(previous),
          text: 'export const fixture = ' + JSON.stringify(role + ':' + phase) + ';\n',
        };
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end(
        'data: ' +
          JSON.stringify({
            model,
            choices: [{ delta: { content: JSON.stringify(answer) }, finish_reason: 'stop' }],
          }) +
          '\n\ndata: [DONE]\n\n',
      );
    } catch (e) {
      errors.push(String(e));
      res.destroy();
    }
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(async () => {
    upstream.closeAllConnections();
    await new Promise((resolve) => upstream.close(resolve));
  });
  const script = path.join(dir, 'check.cjs');
  await fs.writeFile(
    script,
    [
      "const fs = require('node:fs');",
      'fs.appendFileSync(' + JSON.stringify(path.join(dir, 'check-pids')) + ',process.pid+"\\n");',
      'const file = require("node:path").basename(process.cwd()) === "engineering" ? ' +
        JSON.stringify(contractDir + '/deliver.ts') +
        ' : ' +
        JSON.stringify(webDir + '/deliver.ts') +
        ';',
      'if (!fs.readFileSync(file,"utf8").startsWith("export const fixture = ")) process.exitCode = 1;',
      'console.log("已核对本角色的工作树文件");',
    ].join('\n'),
  );
  await fs.mkdir(path.join(dir, 'electron-user'));
  await fs.writeFile(
    path.join(dir, 'config.json'),
    JSON.stringify({
      trustedRoots: [engineering, ui],
      channels: [
        {
          id: 'text',
          name: 'Team fixture',
          protocol: 'openai-chat',
          baseUrl: 'http://127.0.0.1:' + upstream.address().port,
          credentialRef: 'team-ref',
          enabled: true,
          priority: 1,
          supportedModels: targets,
          modelMapping: Object.fromEntries(targets.map((x) => [x, x])),
        },
      ],
      checkProfiles: [{ id: checkId, label: 'Team delivery check', program: process.execPath, args: [script] }],
      policy: {
        mode: 'failover',
        primaryChannelId: 'text',
        failoverQueue: ['text'],
        maxAttempts: 1,
        retryOnStatusCodes: [],
        circuitBreaker: { failureThreshold: 2, cooldownMs: 100, halfOpenMaxCalls: 1 },
      },
    }),
  );
  return { engineering, ui, events, errors };
}
