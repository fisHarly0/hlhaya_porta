import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { studioFixture } from '../../media-channels/test/studio-fixture.mjs';
import { fixture } from './util.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

const sha = (buf) => createHash('sha256').update(buf).digest('hex');

test('020 Core：PNG 蒙版上传血缘、双镜头故事板文稿漂移与安全归档导出', async (t) => {
  const upstream = await studioFixture();
  t.after(() => upstream.close());

  const base = resolveTestRoot("tests");
  await fs.mkdir(base, { recursive: true });
  const dir = await fs.mkdtemp(path.join(base, 'core-studio-v2-'));
  const repo = path.join(dir, 'repo');
  const casDir = path.join(dir, 'cas');
  await fs.mkdir(repo, { recursive: true });
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }));

  const initialDoc = '# 分镜脚本\n第一镜：晨雾中的港湾\n第二镜：灯塔亮起暖光\n';
  await fs.writeFile(path.join(repo, 'storyboard.md'), initialDoc, 'utf8');
  await fs.writeFile(path.join(repo, 'base.png'), upstream.png);

  const env = await fixture(
    t,
    (res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    },
    {
      trustedRoots: [repo],
      mediaChannels: upstream.configs,
      mediaDirectory: casDir,
      mediaCredential: async () => 'studio-token',
    },
  );

  const postJson = (p, body) =>
    env.api(p, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const created = await postJson('/api/sessions', { title: '画室 2.0', workspacePath: repo });
  assert.equal(created.status, 201);
  const sessionId = created.data.id;

  const imported = await postJson('/api/media/import', { sessionId, relativePath: 'base.png' });
  assert.equal(imported.status, 200);
  const baseAsset = imported.data;

  // Reject forged non-PNG mask bytes
  const badMask = await postJson('/api/media/masks', {
    sessionId,
    parentAssetId: baseAsset.id,
    bytesBase64: Buffer.from('not-a-valid-png-file').toString('base64'),
  });
  assert.equal(badMask.ok, false);

  // Accept valid PNG mask & bind style_ref parent
  const maskRes = await postJson('/api/media/masks', {
    sessionId,
    parentAssetId: baseAsset.id,
    bytesBase64: 'data:image/png;base64,' + upstream.mask.toString('base64'),
  });
  assert.equal(maskRes.status, 200);
  const maskAsset = maskRes.data;
  assert.equal(maskAsset.sha256, sha(upstream.mask));
  assert.deepEqual(maskAsset.parentRefs, [
    { assetId: baseAsset.id, role: 'style_ref', expectedSha256: baseAsset.sha256 },
  ]);

  // Save storyboard bound to storyboard.md
  const shot1Id = '11111111-1111-4111-8111-111111111111';
  const shot2Id = '22222222-2222-4222-8222-222222222222';
  const savedSb = await postJson('/api/media/storyboards', {
    sessionId,
    title: '港湾宣传短片',
    shots: [
      {
        id: shot1Id,
        title: 'Shot 1',
        prompt: '晨雾海面远景',
        document: { relativePath: 'storyboard.md', startLine: 2, endLine: 2 },
        firstFrameAssetId: baseAsset.id,
      },
      {
        id: shot2Id,
        title: 'Shot 2',
        prompt: '灯塔特写暖光',
        document: { relativePath: 'storyboard.md', startLine: 3, endLine: 3 },
      },
    ],
  });
  assert.equal(savedSb.status, 200);
  assert.equal(savedSb.data.shots[0].boundDocSha256, sha(Buffer.from(initialDoc, 'utf8')));
  assert.equal(savedSb.data.shots[0].drift, undefined);

  // Modify manuscript & verify drift detection
  const updatedDoc = initialDoc.replace('晨雾中的港湾', '暴雨中的港湾');
  await fs.writeFile(path.join(repo, 'storyboard.md'), updatedDoc, 'utf8');
  const driftedSb = await env.api('/api/media/storyboards?sessionId=' + sessionId);
  assert.equal(driftedSb.status, 200);
  assert.deepEqual(driftedSb.data.shots[0].drift, {
    kind: 'doc_changed',
    oldSha256: sha(Buffer.from(initialDoc, 'utf8')),
    currentSha256: sha(Buffer.from(updatedDoc, 'utf8')),
  });

  // Reject unsafe export paths
  const escaped = await postJson('/api/media/storyboards/export', {
    sessionId,
    relativeDir: '../outside',
  });
  assert.equal(escaped.ok, false);

  // Export storyboard archive with lineage.json
  const exported = await postJson('/api/media/storyboards/export', {
    sessionId,
    relativeDir: 'storyboard-out',
  });
  assert.equal(exported.status, 200);
  assert.equal(exported.data.shotCount, 2);
  const lineageBytes = await fs.readFile(path.join(repo, 'storyboard-out/lineage.json'));
  assert.equal(sha(lineageBytes), exported.data.lineageSha256);
  const lineage = JSON.parse(lineageBytes.toString('utf8'));
  assert.equal(lineage.title, '港湾宣传短片');
  assert.equal(lineage.shots[0].firstFrame.sha256, baseAsset.sha256);
  assert.equal(lineage.shots[0].drift.kind, 'doc_changed');
});
