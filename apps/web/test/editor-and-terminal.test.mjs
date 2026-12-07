import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer as httpServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const webRoot = fileURLToPath(new URL('..', import.meta.url));

test('parseAnsiSegments 精准渲染 16 色与修饰样式，绝不泄露控制字符', async (t) => {
  const vite = await createServer({
    root: webRoot,
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());

  const { parseAnsiSegments, segmentClassName } = await vite.ssrLoadModule(
    '/src/workspace-dock/ansi-render.ts',
  );
  const raw =
    '\x1b[1;31mFAIL\x1b[0m \x1b[92mPASS\x1b[39m \x1b[2;44mDIM_BG\x1b[0m \x1b[2JTAIL';
  const segs = parseAnsiSegments(raw);

  assert.equal(segs.map((s) => s.text).join(''), 'FAIL PASS DIM_BG TAIL');
  for (const seg of segs) {
    assert.equal(seg.text.includes('\x1b'), false, '渲染段中不得包含原始 ESC 字节');
  }
  assert.match(segmentClassName(segs[0]), /ansi-fg-red/);
  assert.match(segmentClassName(segs[0]), /ansi-bold/);
  const passSeg = segs.find((s) => s.text.includes('PASS'));
  assert.match(segmentClassName(passSeg), /ansi-fg-bright-green/);
  const dimSeg = segs.find((s) => s.text.includes('DIM_BG'));
  assert.match(segmentClassName(dimSeg), /ansi-dim/);
  assert.match(segmentClassName(dimSeg), /ansi-bg-blue/);
});

test('codemirror-languages 语言识别与按需懒加载契约', async (t) => {
  const vite = await createServer({
    root: webRoot,
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());

  const { detectLanguageLabel, loadLanguageExtension } = await vite.ssrLoadModule(
    '/src/workspace-dock/components/codemirror-languages.ts',
  );

  assert.equal(detectLanguageLabel('src/app.tsx'), 'TSX');
  assert.equal(detectLanguageLabel('pkg/Cargo.rs'), 'Rust');
  assert.equal(detectLanguageLabel('script.py'), 'Python');
  assert.equal(detectLanguageLabel('notes.txt'), 'TXT');
  assert.equal(detectLanguageLabel('README'), 'Plain Text');

  const tsExt = await loadLanguageExtension('src/app.ts');
  const jsonExt = await loadLanguageExtension('package.json');
  const plainExt = await loadLanguageExtension('notes.txt');
  assert.ok(tsExt);
  assert.ok(jsonExt);
  assert.equal(plainExt, null);
});
