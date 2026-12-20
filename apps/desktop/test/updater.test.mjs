import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DesktopUpdater,
  compareSemver,
  desktopUpdateCommand,
  isAllowedUpdateUrl,
} from '../dist/updater.js';

test('compareSemver handles prerelease, v-prefix, desktop/ prefix and core versions', () => {
  assert.ok(compareSemver('3.2.0-rc1', '3.2.0') > 0);
  assert.ok(compareSemver('3.2.0-rc1', '3.2.0-rc2') > 0);
  assert.equal(compareSemver('3.2.0', 'v3.2.0'), 0);
  assert.ok(compareSemver('3.2.0', 'desktop/v3.2.1') > 0);
  assert.ok(compareSemver('3.2.1', '3.2.0') < 0);
  assert.ok(compareSemver('3.2.0', '3.2.0-rc9') < 0);
});

test('isAllowedUpdateUrl strictly enforces HTTPS allowlist and rejects untrusted hosts/ports/creds', () => {
  assert.equal(isAllowedUpdateUrl('https://api.hlhaya.cn/api/v1/porta/desktop/latest'), true);
  assert.equal(isAllowedUpdateUrl('https://github.com/fisHarly0/hlhaya_porta/releases/tag/v3.2.0'), true);
  assert.equal(isAllowedUpdateUrl('https://objects.githubusercontent.com/assets/setup.exe'), true);
  assert.equal(isAllowedUpdateUrl('http://api.hlhaya.cn/setup.exe'), false);
  assert.equal(isAllowedUpdateUrl('https://api.hlhaya.cn:8443/setup.exe'), false);
  assert.equal(isAllowedUpdateUrl('https://user:pass@api.hlhaya.cn/setup.exe'), false);
  assert.equal(isAllowedUpdateUrl('https://evil.example/Porta-Setup.exe'), false);
  assert.equal(isAllowedUpdateUrl('http://127.0.0.1:9999/setup.exe', false), false);
  assert.equal(isAllowedUpdateUrl('http://127.0.0.1:9999/setup.exe', true), true);
});

test('desktopUpdateCommand rejects malformed sha256, path traversal filename and extra keys', () => {
  assert.equal(desktopUpdateCommand.safeParse({ action: 'check' }).success, true);
  assert.equal(desktopUpdateCommand.safeParse({ action: 'check', extra: 1 }).success, false);
  assert.equal(
    desktopUpdateCommand.safeParse({
      action: 'download',
      url: 'https://api.hlhaya.cn/setup.exe',
      expectedSha256: 'not-a-sha',
    }).success,
    false,
  );
  assert.equal(
    desktopUpdateCommand.safeParse({
      action: 'download',
      url: 'https://api.hlhaya.cn/setup.exe',
      filename: '../evil.exe',
    }).success,
    false,
  );
});

test('DesktopUpdater checks official manifest first, falls back to GitHub Releases, and guards open()', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'porta-updater-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const opened = [];
  const goodHash = 'a'.repeat(64);

  // 1. Official primary succeeds
  const officialUpdater = new DesktopUpdater({
    currentVersion: '3.2.0-rc1',
    downloadsDir: dir,
    openExternal: (u) => {
      opened.push(u);
    },
    request: async (url) => {
      assert.equal(String(url), 'https://api.hlhaya.cn/api/v1/porta/desktop/latest');
      return Response.json({
        version: '3.2.0',
        downloadUrl: 'https://porta.hlhaya.cn/downloads/Porta-Setup-3.2.0.exe',
        releaseUrl: 'https://porta.hlhaya.cn/#download',
        sha256: goodHash,
        sizeBytes: 84_000_000,
      });
    },
  });
  const res1 = await officialUpdater.run({ action: 'check' });
  assert.equal(res1.kind, 'checked');
  assert.equal(res1.info.source, 'official');
  assert.equal(res1.info.hasUpdate, true);
  assert.equal(res1.info.latestVersion, '3.2.0');
  assert.equal(res1.info.sha256, goodHash);

  // 2. Official fails -> GitHub Releases fallback picks Windows .exe & digest
  const ghHash = 'b'.repeat(64);
  const fallbackUpdater = new DesktopUpdater({
    currentVersion: '3.2.0-rc1',
    downloadsDir: dir,
    openExternal: (u) => {
      opened.push(u);
    },
    request: async (url) => {
      if (String(url).includes('api.hlhaya.cn')) return new Response('unavailable', { status: 503 });
      return Response.json({
        tag_name: 'v3.2.0',
        html_url: 'https://github.com/fisHarly0/hlhaya_porta/releases/tag/v3.2.0',
        published_at: '2026-12-20T00:00:00Z',
        body: 'Release notes',
        assets: [
          {
            name: 'hlhaya-porta-3.2.0-setup.exe',
            browser_download_url: 'https://github.com/fisHarly0/hlhaya_porta/releases/download/v3.2.0/hlhaya-porta-3.2.0-setup.exe',
            size: 91_234_567,
            digest: `sha256:${ghHash}`,
          },
        ],
      });
    },
  });
  const res2 = await fallbackUpdater.run({ action: 'check' });
  assert.equal(res2.kind, 'checked');
  assert.equal(res2.info.source, 'github');
  assert.equal(res2.info.hasUpdate, true);
  assert.equal(res2.info.sha256, ghHash);
  assert.match(res2.info.downloadUrl, /setup\.exe$/);

  // 3. Both unreachable -> honest error
  const offlineUpdater = new DesktopUpdater({
    currentVersion: '3.2.0',
    downloadsDir: dir,
    openExternal: () => {},
    request: async () => new Response('', { status: 500 }),
  });
  const res3 = await offlineUpdater.run({ action: 'check' });
  assert.equal(res3.kind, 'error');
  assert.equal(res3.code, 'UPDATE_SOURCE_UNREACHABLE');

  // 4. open() enforces allowlist
  assert.equal((await officialUpdater.run({ action: 'open', url: 'https://evil.example/' })).kind, 'error');
  assert.equal(opened.length, 0);
  assert.equal(
    (await officialUpdater.run({ action: 'open', url: 'https://github.com/fisHarly0/hlhaya_porta/releases' })).kind,
    'opened',
  );
  assert.equal(opened.length, 1);
});

test('DesktopUpdater streaming download verifies SHA-256, rejects bad redirects, and wipes tampered .part files', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'porta-dl-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const payload = Buffer.from('porta-installer-binary-payload-v3.2.0');
  const expectedSha = createHash('sha256').update(payload).digest('hex');

  const server = createServer((req, res) => {
    if (req.url === '/redirect-good') {
      res.writeHead(302, { Location: '/Porta-3.2.0-Setup.exe' });
      res.end();
      return;
    }
    if (req.url === '/redirect-evil') {
      res.writeHead(302, { Location: 'https://evil.example/malware.exe' });
      res.end();
      return;
    }
    if (req.url === '/Porta-3.2.0-Setup.exe') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(payload);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  const updater = new DesktopUpdater({
    currentVersion: '3.2.0-rc1',
    downloadsDir: dir,
    openExternal: () => {},
    allowLoopback: true,
  });

  // 1. Valid redirect + matching SHA-256 -> atomic write + verified
  const ok = await updater.run({
    action: 'download',
    url: `${base}/redirect-good`,
    expectedSha256: expectedSha,
    filename: 'Porta-3.2.0-Setup.exe',
  });
  assert.equal(ok.kind, 'downloaded');
  assert.equal(ok.verified, true);
  assert.equal(ok.sha256, expectedSha);
  assert.deepEqual(await readFile(ok.filePath), payload);

  // 2. Tampered / mismatched SHA-256 -> SHA256_MISMATCH and NO leftover .part files
  const bad = await updater.run({
    action: 'download',
    url: `${base}/Porta-3.2.0-Setup.exe`,
    expectedSha256: '0'.repeat(64),
    filename: 'Tampered-Setup.exe',
  });
  assert.equal(bad.kind, 'error');
  assert.equal(bad.code, 'SHA256_MISMATCH');
  const entriesAfterBad = await readdir(dir);
  assert.deepEqual(entriesAfterBad, ['Porta-3.2.0-Setup.exe']);

  // 3. Redirect to untrusted external host -> UNTRUSTED_UPDATE_URL
  const evil = await updater.run({
    action: 'download',
    url: `${base}/redirect-evil`,
  });
  assert.equal(evil.kind, 'error');
  assert.equal(evil.code, 'UNTRUSTED_UPDATE_URL');
});
