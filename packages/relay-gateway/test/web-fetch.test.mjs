import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { fetchWebPage, validateWebFetchUrl, WebFetchFault } from '../dist/index.js';

test('042 Gateway：受控 web_fetch 校验 SSRF 边界、跟随安全跳转、gzip 解压与正文 Markdown 提取', async (t) => {
  await assert.rejects(
    () => fetchWebPage('http://127.0.0.1:8080/secret'),
    (e) => e instanceof WebFetchFault && e.code === 'WEB_FETCH_PRIVATE_BLOCKED',
  );
  await assert.rejects(
    () => fetchWebPage('http://169.254.169.254/latest/meta-data'),
    (e) => e instanceof WebFetchFault && e.code === 'WEB_FETCH_PRIVATE_BLOCKED',
  );
  await assert.rejects(
    () => fetchWebPage('file:///C:/Windows/win.ini'),
    (e) => e instanceof WebFetchFault && e.code === 'WEB_FETCH_PRIVATE_BLOCKED',
  );
  assert.throws(
    () => validateWebFetchUrl('http://10.0.0.5/internal', true),
    (e) => e instanceof WebFetchFault && e.code === 'WEB_FETCH_PRIVATE_BLOCKED',
  );

  const server = http.createServer((req, res) => {
    if (req.url === '/redirect-ok') {
      res.writeHead(302, { location: '/article' });
      res.end();
      return;
    }
    if (req.url === '/redirect-ssrf') {
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' });
      res.end();
      return;
    }
    if (req.url === '/article') {
      const secretSample = 'sk-' + 'live_web_secret_9876543210abcdef';
      const html = `<html><head><title>Portal Docs</title></head><body><nav>Menu</nav><main><h1>Overview</h1><p>Read <a href="/next">next page</a> key=${secretSample}</p></main></body></html>`;
      const gz = gzipSync(Buffer.from(html, 'utf8'));
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'gzip' });
      res.end(gz);
      return;
    }
    if (req.url === '/image.png') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      return;
    }
    if (req.url === '/sample.pdf') {
      res.writeHead(200, { 'content-type': 'application/pdf' });
      res.end(Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF'));
      return;
    }
    if (req.url === '/huge.txt') {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('A'.repeat(40_000));
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const page = await fetchWebPage(`${baseUrl}/redirect-ok`, { allowLoopbackForTests: true });
  assert.equal(page.finalUrl, `${baseUrl}/article`);
  assert.equal(page.title, 'Portal Docs');
  assert.ok(page.markdown.includes('# Overview'));
  assert.ok(page.markdown.includes(`[next page](${baseUrl}/next)`));
  assert.ok(!page.markdown.includes('live_web_secret_9876543210'), 'secret must be redacted from fetched HTML');

  await assert.rejects(
    () => fetchWebPage(`${baseUrl}/redirect-ssrf`, { allowLoopbackForTests: true }),
    (e) => e instanceof WebFetchFault && e.code === 'WEB_FETCH_PRIVATE_BLOCKED',
  );
  await assert.rejects(
    () => fetchWebPage(`${baseUrl}/image.png`, { allowLoopbackForTests: true }),
    (e) => e instanceof WebFetchFault && e.code === 'WEB_FETCH_UNSUPPORTED_TYPE',
  );

  const pdfRes = await fetchWebPage(`${baseUrl}/sample.pdf`, { allowLoopbackForTests: true });
  assert.equal(pdfRes.contentType, 'application/pdf');
  assert.ok(pdfRes.rawPdfBytes && Buffer.from(pdfRes.rawPdfBytes).toString('latin1').startsWith('%PDF-1.4'));

  const truncRes = await fetchWebPage(`${baseUrl}/huge.txt`, {
    allowLoopbackForTests: true,
    maxBytes: 16 * 1024,
    maxChars: 2000,
  });
  assert.equal(truncRes.truncated, true);
  assert.ok(truncRes.markdown.length < 2500);
});
