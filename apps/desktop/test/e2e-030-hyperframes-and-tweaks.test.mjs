import assert from 'node:assert/strict';
import { execFile as execFileCb } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { probeMediaFile } from '../../../packages/core/dist/index.js';
import { runTestElectron } from './run-test-electron.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

const execFile = promisify(execFileCb);
const TEST_BASE = resolveTestRoot("tests");

const TWEAKS_MOTION_HTML = `<!doctype html>
<html>
<head>
  <title>Porta Brand Intro</title>
  <style>
    :root { --tweak-titleSize: 28px; --tweak-accent: #1f4e3d; }
    html, body { margin: 0; width: 100%; height: 100%; background: #f8f6f0; display: flex; align-items: center; justify-content: center; font-family: sans-serif; }
    #hero { color: var(--tweak-accent); font-size: var(--tweak-titleSize); font-weight: 700; transition: none; }
  </style>
  <script id="porta-tweaks-manifest" type="application/json">
  {
    "title": "片头微调",
    "controls": [
      { "key": "titleSize", "label": "主标题字号", "kind": "range", "min": 18, "max": 64, "step": 2, "unit": "px", "defaultValue": 28 },
      { "key": "accent", "label": "品牌主色", "kind": "color", "defaultValue": "#1f4e3d" }
    ]
  }
  </script>
</head>
<body>
  <div id="hero">PORTA 3.0</div>
  <img src="http://127.0.0.1:9999/leak.png" alt="ssrf-probe" style="display:none" />
  <script>
    window.__portaSeekFrame = function(frame, fps) {
      var el = document.getElementById('hero');
      if (el) el.style.transform = 'translateY(' + Math.round((1 - Math.min(1, frame / Math.max(1, fps * 0.5))) * 24) + 'px)';
    };
  </script>
</body>
</html>`;

test('030 正式窗口：DESIGN.md 自动注入、Tweaks 免重跑微调固化、隔离离屏渲染 MP4-as-chip 与外联 SSRF 100% 拦截', async (t) => {
  await mkdir(TEST_BASE, { recursive: true });
  const dir = await mkdtemp(path.join(TEST_BASE, 'hyperframes-030-'));
  const repo = path.join(dir, 'repo');
  await mkdir(repo, { recursive: true });
  await execFile('git', ['init'], { cwd: repo });
  await execFile('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
  await execFile('git', ['config', 'user.name', 'Test'], { cwd: repo });
  await writeFile(
    path.join(repo, 'DESIGN.md'),
    `# Porta Studio Design Contract\n- Primary Brand Color: #1f4e3d\n- Paper Surface: #f8f6f0\n- Typography Font: Source Han Serif SC, Inter\n- Border Radius: 10px\n- Motion Rule: Deterministic cubic-bezier, zero bounce\n`,
    'utf8',
  );
  await execFile('git', ['add', '.'], { cwd: repo });
  await execFile('git', ['commit', '-m', 'init design contract'], { cwd: repo });

  let llmHitCount = 0;
  let capturedSystemText = '';
  const mockUpstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyStr = Buffer.concat(chunks).toString('utf8');
    if (req.url?.includes('/chat/completions')) {
      llmHitCount += 1;
      capturedSystemText = bodyStr;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const reply = '已按品牌契约生成可微调动效工件：\n\n```html\n' + TWEAKS_MOTION_HTML + '\n```\n';
      res.write(
        `data: ${JSON.stringify({
          id: 'chat-030',
          choices: [{ index: 0, delta: { content: reply }, finish_reason: null }],
        })}\n\n`,
      );
      res.write(
        `data: ${JSON.stringify({
          id: 'chat-030',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 48, completion_tokens: 64, total_tokens: 112 },
        })}\n\n`,
      );
      res.end('data: [DONE]\n\n');
      return;
    }
    res.writeHead(404).end();
  });

  mockUpstream.listen(0, '127.0.0.1');
  await once(mockUpstream, 'listening');
  const mockOrigin = `http://127.0.0.1:${mockUpstream.address().port}`;

  try {
    await writeFile(
      path.join(dir, 'config.json'),
      JSON.stringify({
        trustedRoots: [repo],
        channels: [
          {
            id: 'chat-030',
            name: 'Chat 030',
            protocol: 'openai-chat',
            baseUrl: mockOrigin + '/v1',
            credentialRef: 'no-key',
            noKey: true,
            enabled: true,
            priority: 1,
            supportedModels: ['gpt-5.4'],
          },
        ],
        policy: {
          mode: 'failover',
          primaryChannelId: 'chat-030',
          failoverQueue: ['chat-030'],
          maxAttempts: 1,
          retryOnStatusCodes: [],
          circuitBreaker: { failureThreshold: 3, cooldownMs: 200, halfOpenMaxCalls: 1 },
        },
      }),
      'utf8',
    );

    const { output, pids } = await runTestElectron(dir, 'phase5-030', 'HYPERFRAMES_TWEAKS_030_OK');

    assert.equal(llmHitCount, 1, 'Tweaks 滑杆微调、固化参数与导出 MP4 芯片全程不得额外请求大模型');
    assert.match(
      capturedSystemText,
      /#1f4e3d/i,
      '对话轮次系统上下文必须自动注入工作区 DESIGN.md 中的品牌主色 #1f4e3d',
    );
    const m = /HYPERFRAMES_TWEAKS_030_OK (\{.+\})/.exec(output);
    assert.ok(m, `应输出 HYPERFRAMES_TWEAKS_030_OK，实际输出: ${output}`);
    const receipt = JSON.parse(m[1]);
    const casFile = path.join(dir, 'hlhaya_porta', 'media', receipt.sha);
    const mp4Probed = await probeMediaFile(casFile);
    assert.equal(mp4Probed.hasVideo, true);
    assert.ok(Math.abs(mp4Probed.durationSec - 1.0) < 0.25);
    t.diagnostic('030 实窗已退出 PID ' + pids.join(', '));
  } finally {
    mockUpstream.closeAllConnections();
    await new Promise((r) => mockUpstream.close(r));
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});
