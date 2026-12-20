import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { git, sha } from './file-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';
import { studioFixture } from '../../../packages/media-channels/test/studio-fixture.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

test(
  '007 正式图像与视频工作台：双驱动、CAS、文稿漂移、同单恢复及丢回执查单',
  { skip: process.platform !== 'win32', timeout: 360000 },
  async (t) => {
    const base = resolveTestRoot("tests");
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, 'studio-007-')),
      repo = path.join(dir, 'repo'),
      cas = path.join(dir, 'cas');
    t.after(() => fs.rm(dir, { force: true, recursive: true, maxRetries: 8, retryDelay: 200 }));
    const upstream = await studioFixture();
    t.after(() => upstream.close());
    const { configs, png, avi, calls, controls } = upstream;
    const byPath = (method, endpoint) => calls.filter((c) => c.method === method && c.path === endpoint);
    const post = (endpoint) => byPath('POST', endpoint);
    const write = (file, data) => fs.writeFile(path.join(dir, file), data);
    const readState = async () => JSON.parse(await fs.readFile(path.join(dir, 'studio-state.json'), 'utf8'));
    const doc = '# 分镜\n镜头一：窗边\n镜头二：雨滴\n';
    const changed = doc.replace('窗边', '河畔');
    await fs.mkdir(repo);
    await fs.mkdir(path.join(dir, 'electron-user'));
    await write('repo/storyboard.md', doc);
    await write('repo/reference.png', upstream.mask);
    git(repo, 'init', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, 'commit', '-m', 'Isolated storyboard');
    const credential = 'media-test';
    await write(
      'config.json',
      JSON.stringify({
        trustedRoots: [repo],
        channels: [
          {
            id: 'studio',
            name: 'Window fixture',
            protocol: 'openai-chat',
            baseUrl: upstream.origin,
            credentialRef: credential,
            enabled: true,
            priority: 1,
            supportedModels: ['unused'],
          },
        ],
        mediaChannels: configs,
        policy: {
          mode: 'failover',
          primaryChannelId: 'studio',
          failoverQueue: ['studio'],
          maxAttempts: 1,
          retryOnStatusCodes: [],
          circuitBreaker: { failureThreshold: 2, cooldownMs: 100, halfOpenMaxCalls: 1 },
        },
      }),
    );
    const previous = process.env.HLHAYA_PORTA_MEDIA_DIR;
    process.env.HLHAYA_PORTA_MEDIA_DIR = cas;
    t.after(() => {
      if (previous === undefined) delete process.env.HLHAYA_PORTA_MEDIA_DIR;
      else process.env.HLHAYA_PORTA_MEDIA_DIR = previous;
    });
    async function launch(mode) {
      const { output, pids } = await runTestElectron(dir, mode, 'STUDIO_WINDOW_OK');
      t.diagnostic(mode + ' 已退出 PID ' + pids.join(', '));
      for (const row of output.split(/\r?\n/))
        if (/^STUDIO_(MEDIA|RECOVERY|DRIFT) /.test(row)) t.diagnostic(row);
    }
    controls.completeComfy = true;
    await launch('studio-create');
    const first = await readState();
    assert.equal(post('/v1/images/generations').length, 1);
    assert.equal(post('/v1/images/edits').length, 1);
    const edited = post('/v1/images/edits')[0];
    assert.match(edited.type, /multipart\/form-data/);
    assert.ok(edited.bytes.includes(png) && edited.bytes.includes(upstream.mask));
    assert.equal(post('/prompt').length, 1);
    assert.ok(byPath('GET', '/history/workflow-1').length > 0);
    assert.ok(byPath('GET', '/view').length > 0);
    const sent = post('/prompt')[0];
    assert.equal(sent.body.prompt['3'].inputs.seed, 73);
    assert.equal(sent.body.prompt['3'].inputs.steps, 9);
    for (const promptText of [
      post('/v1/images/generations')[0].body.prompt,
      sent.body.prompt['1'].inputs.text,
      post('/jobs')[0].body.prompt,
    ]) {
      assert.ok(promptText.includes('镜头一：窗边') && promptText.includes('镜头二：雨滴'));
      assert.ok(!promptText.includes('# 分镜'));
    }
    assert.equal(first.workflowSha, sha(JSON.stringify(sent.body.prompt)));
    assert.equal(first.docSha, sha(doc));
    assert.equal(first.pngSha, sha(png));
    assert.deepEqual(await fs.readFile(path.join(cas, first.pngSha)), png);
    assert.deepEqual(
      (await fs.readdir(cas)).filter((f) => /^[a-f0-9]{64}$/.test(f)).sort(),
      [sha(upstream.mask), sha(png)].sort(),
    );
    assert.equal(post('/jobs').length, 1);
    const original = post('/jobs')[0],
      frame = original.body.references[0];
    assert.equal(frame.role, 'first_frame');
    assert.equal(frame.assetId, first.imageId);
    assert.equal(frame.sha256, first.pngSha);
    assert.deepEqual(Buffer.from(frame.bytesBase64, 'base64'), png);
    assert.ok(original.key && original.key === original.body.idempotencyKey);
    assert.equal(first.remoteId, 'job-1');
    const firstPolls = byPath('GET', '/jobs/job-1').length;
    controls.completeVideo = true;
    controls.loseNextVideo = true;
    await launch('studio-recover');
    const recovered = await readState();
    assert.ok(byPath('GET', '/jobs/job-1').length > firstPolls);
    assert.equal(post('/jobs').length, 2);
    assert.equal(post('/jobs').filter((c) => c.key === original.key).length, 1);
    assert.equal(recovered.videoSha, sha(avi));
    assert.deepEqual(await fs.readFile(path.join(cas, recovered.videoSha)), avi);
    const lostKey = post('/jobs')[1].key;
    assert.notEqual(lostKey, original.key);
    await write('repo/storyboard.md', changed);
    await launch('studio-reconcile');
    assert.equal(post('/jobs').length, 2);
    assert.ok(byPath('GET', '/jobs/by-key/' + encodeURIComponent(lostKey)).length >= 1);
    assert.equal(post('/v1/images/generations').length, 1);
    assert.equal(post('/prompt').length, 1);
    assert.ok(
      calls.filter((c) => c.method === 'POST').every((c) => c.authorization === 'Bearer studio-window-token'),
    );
    assert.equal(post('/v1/images/edits').length, 1);
    t.diagnostic(
      '图像生成及蒙版编辑各 POST 1，Comfy POST 1，视频两笔各 POST 1，原单 ' +
        first.remoteId +
        '，文稿旧 ' +
        sha(doc) +
        ' 新 ' +
        sha(changed),
    );
  },
);
