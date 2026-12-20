import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { git, sha } from './file-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';
import { studioFixture } from '../../../packages/media-channels/test/studio-fixture.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

test(
  '020 正式窗口：交互式 Canvas 蒙版绘制、双镜头故事板首帧转视频串联、归档血缘导出与文稿漂移告警',
  { skip: process.platform !== 'win32', timeout: 240000 },
  async (t) => {
    const base = resolveTestRoot("tests");
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, 'studio-020-'));
    const repo = path.join(dir, 'repo');
    const cas = path.join(dir, 'cas');
    t.after(() => fs.rm(dir, { force: true, recursive: true, maxRetries: 8, retryDelay: 200 }));

    const upstream = await studioFixture();
    upstream.controls.completeVideo = true;
    t.after(() => upstream.close());

    await fs.mkdir(repo, { recursive: true });
    await fs.mkdir(path.join(dir, 'electron-user'), { recursive: true });
    await fs.writeFile(
      path.join(repo, 'storyboard.md'),
      '# 分镜总稿\n第一镜：窗边晨雾\n第二镜：灯塔微光\n',
      'utf8',
    );
    await fs.writeFile(path.join(repo, 'base.png'), upstream.png);
    git(repo, 'init', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, 'commit', '-m', 'Init studio v2 repo');

    await fs.writeFile(
      path.join(dir, 'config.json'),
      JSON.stringify({
        trustedRoots: [repo],
        channels: [
          {
            id: 'studio-chat',
            name: 'Studio Chat Fixture',
            protocol: 'openai-chat',
            baseUrl: upstream.origin,
            credentialRef: 'media-test',
            enabled: true,
            priority: 1,
            supportedModels: ['gpt-6-astra'],
          },
        ],
        mediaChannels: upstream.configs,
        policy: {
          mode: 'failover',
          primaryChannelId: 'studio-chat',
          failoverQueue: ['studio-chat'],
          maxAttempts: 1,
          retryOnStatusCodes: [],
          circuitBreaker: { failureThreshold: 2, cooldownMs: 100, halfOpenMaxCalls: 1 },
        },
      }),
      'utf8',
    );

    const prevMediaDir = process.env.HLHAYA_PORTA_MEDIA_DIR;
    process.env.HLHAYA_PORTA_MEDIA_DIR = cas;
    t.after(() => {
      if (prevMediaDir === undefined) delete process.env.HLHAYA_PORTA_MEDIA_DIR;
      else process.env.HLHAYA_PORTA_MEDIA_DIR = prevMediaDir;
    });

    const { pids } = await runTestElectron(dir, 'phase4-studio-v2', 'STUDIO_V2_WINDOW_PASS');
    t.diagnostic('020 实窗已退出 PID ' + pids.join(', '));

    const edits = upstream.calls.filter((c) => c.method === 'POST' && c.path === '/v1/images/edits');
    assert.equal(edits.length, 1);
    assert.match(edits[0].type, /multipart\/form-data/);
    assert.ok(edits[0].bytes.includes(upstream.png), '底图原始字节已发送');

    const generations = upstream.calls.filter((c) => c.method === 'POST' && c.path === '/v1/images/generations');
    assert.equal(generations.length, 2, '双镜头各自生成首帧图');
    assert.ok(generations[0].body.prompt.includes('第一镜：窗边晨雾'));
    assert.ok(generations[1].body.prompt.includes('第二镜：灯塔微光'));

    const videos = upstream.calls.filter((c) => c.method === 'POST' && c.path === '/jobs');
    assert.equal(videos.length, 1, '第一镜首帧流转生成分镜视频');
    assert.equal(videos[0].body.references[0].role, 'first_frame');
    assert.equal(videos[0].body.references[0].sha256, sha(upstream.png));

    const lineagePath = path.join(repo, 'storyboard-archive', 'lineage.json');
    const lineage = JSON.parse(await fs.readFile(lineagePath, 'utf8'));
    assert.equal(lineage.shots.length, 2);
    assert.equal(lineage.shots[0].firstFrame.sha256, sha(upstream.png));
    assert.equal(lineage.shots[0].videoClip.sha256, sha(upstream.avi));
    await fs.access(path.join(repo, 'storyboard-archive', 'shot-01-frame.png'));
    await fs.access(path.join(repo, 'storyboard-archive', 'shot-01-clip.avi'));
  },
);
