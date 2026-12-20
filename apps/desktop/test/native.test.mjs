import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { git } from './file-fixture.mjs';
import { startMediaMock } from '../../../packages/media-channels/test/mock.mjs';
import { runTestElectron } from './run-test-electron.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

const broken = 'export const task: number = "broken"; // PRIVATE_CHANGED_LINE\n';
const fixed = 'export const task: number = 7; // PRIVATE_CHANGED_LINE\n';
test(
  '005 正式 Electron：登记检查返工、只读复核、托盘继续、指定 A/B、丢回执重启查单',
  { skip: process.platform !== 'win32', timeout: 360000 },
  async (t) => {
    const base = resolveTestRoot("tests");
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, 'native-005-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }));
    const root = path.join(dir, 'repo');
    await fs.mkdir(path.join(root, 'src'), { recursive: true });
    git(root, 'init', '-b', 'main');
    git(root, 'config', 'user.name', 'Fixture');
    git(root, 'config', 'user.email', 'fixture@example.invalid');
    await fs.writeFile(path.join(root, 'contract.txt'), 'number contract\n');
    await fs.writeFile(path.join(root, '.gitattributes'), '* -text\n');
    await fs.writeFile(path.join(root, 'src', 'index.ts'), 'export const initial = true;\n');
    await fs.writeFile(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: { strict: true, noEmit: true, skipLibCheck: true, types: [] },
        include: ['src/**/*.ts'],
      }),
    );
    git(root, 'add', '.');
    git(root, 'commit', '-m', 'Initialize isolated acceptance fixture');
    const tsc = await fs.realpath(
      fileURLToPath(new URL('../../../node_modules/typescript/bin/tsc', import.meta.url)),
    );
    const script = path.join(dir, 'check.cjs');
    await fs.writeFile(
      script,
      'require("node:fs").appendFileSync(' +
        JSON.stringify(path.join(dir, 'check-pids')) +
        ',process.pid+"\\n");require(' +
        JSON.stringify(tsc) +
        ');',
    );
    const models = [],
      errors = [];
    let edits = 0;
    const upstream = createServer(async (req, res) => {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        assert.equal(req.headers.authorization, 'Bearer test-005-token');
        const request = JSON.parse(body);
        models.push(request.model);
        if (JSON.stringify(request.messages).includes('退出时核对正在运行的执行实例')) {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write(': waiting for explicit shutdown\n\n');
          await fs.writeFile(path.join(dir, 'waiting-for-quit'), 'active');
          return;
        }
        let result;
        if (request.model === 'writer-up') {
          edits++;
          if (edits === 2) {
            const context = JSON.stringify(request.messages);
            assert.ok(context.includes('PRIVATE_CHANGED_LINE'));
            assert.ok(context.includes(createHash('sha256').update(broken).digest('hex')));
            assert.ok(context.includes('CHECK_FAILED'));
          }
          result = {
            relativePath: 'src/task.ts',
            expectedSha256: edits === 1 ? null : createHash('sha256').update(broken).digest('hex'),
            text: edits === 1 ? broken : fixed,
          };
        } else {
          assert.equal(request.model, 'review-up');
          assert.doesNotMatch(JSON.stringify(request.messages), /PRIVATE_CHANGED_LINE/);
          assert.ok(!request.tools?.length, '复核位不应收到工具');
          result = { verdict: 'pass', reason: '已核对获授权的登记检查摘要' };
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end(
          'data: ' +
            JSON.stringify({
              model: request.model,
              choices: [{ delta: { content: JSON.stringify(result) }, finish_reason: 'stop' }],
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
    const media = await startMediaMock();
    t.after(() => media.close());
    const channels = [
      {
        id: 'text',
        name: 'fixture',
        protocol: 'openai-chat',
        baseUrl: 'http://127.0.0.1:' + upstream.address().port,
        credentialRef: '005-ref',
        enabled: true,
        priority: 1,
        supportedModels: ['writer-model', 'review-model'],
        modelMapping: { 'writer-model': 'writer-up', 'review-model': 'review-up' },
      },
    ];
    const mediaChannels = ['A', 'B', 'C'].map((id) => {
      const kind = id === 'A' ? 'image' : 'video',
        model = id + '-model';
      return {
        id,
        name: id,
        kind,
        driver: 'local-mock',
        endpointUrl: media.endpoint(id),
        enabled: true,
        supportedModels: [model],
        modelMapping: { [model]: id + '-up' },
        capabilities: {
          supportsUpstreamIdempotencyKey: true,
          supportsQueryByIdempotencyKey: true,
          supportsRemoteCancel: false,
        },
      };
    });
    await fs.mkdir(path.join(dir, 'electron-user'));
    await fs.writeFile(
      path.join(dir, 'config.json'),
      JSON.stringify({
        trustedRoots: [root],
        channels,
        mediaChannels,
        checkProfiles: [
          {
            id: 'types',
            label: 'TypeScript',
            program: process.execPath,
            args: [script, '--noEmit', '--pretty', 'false'],
          },
        ],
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
    async function launch(mode) {
      const { output, pids } = await runTestElectron(dir, mode, 'NATIVE_WINDOW_OK');
      t.diagnostic(mode + ' 已退出 PID ' + pids.join(', '));
      for (const line of output.split(/\r?\n/))
        if (/^NATIVE_(CODE|RECOVERED|ACTIVE_ON_QUIT|THEME) /.test(line)) t.diagnostic(line);
    }
    await launch('native-main');
    assert.deepEqual(errors, []);
    assert.deepEqual(models, ['writer-up', 'writer-up', 'review-up']);
    assert.deepEqual(
      media.submissions.map((s) => s.channelId),
      ['A', 'B', 'A'],
    );
    assert.equal(media.submissions[0].params.count, 1);
    assert.equal(media.submissions[1].params.durationSec, 5);
    assert.equal(media.submissions[1].references.length, 1);
    media.dropNextReceipt('B');
    await launch('native-drop');
    assert.deepEqual(
      media.submissions.map((s) => s.channelId),
      ['A', 'B', 'A', 'A', 'B'],
    );
    const lost = media.submissions.at(-1);
    await launch('native-recover');
    assert.deepEqual(
      media.submissions.map((s) => s.channelId),
      ['A', 'B', 'A', 'A', 'B'],
    );
    assert.ok(media.queries.some((q) => q.channelId === 'B' && q.idempotencyKey === lost.idempotencyKey));
    assert.equal(media.submissions.filter((s) => s.channelId === 'C').length, 0);
    assert.ok(
      media.submissions
        .filter((s) => s.channelId === 'B')
        .every(
          (s) =>
            s.references.length === 1 &&
            s.references[0].role === 'first_frame' &&
            s.references[0].byteLength > 0 &&
            s.references[0].matches,
        ),
    );
    assert.deepEqual(models, ['writer-up', 'writer-up', 'review-up', 'writer-up']);
    t.diagnostic(
      '媒体 POST ' +
        JSON.stringify(
          media.submissions.map((s) => ({
            channel: s.channelId,
            model: s.model,
            seconds: s.params.durationSec,
            refs: s.references,
          })),
        ),
    );
  },
);
