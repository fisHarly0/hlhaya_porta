import assert from 'node:assert/strict';
import test from 'node:test';
import { csvToMarkdownTable, describePortaError, extractPortaErrorCode, extractReadableHtml } from '../dist/index.js';

test('038 Contracts：extractPortaErrorCode 与 describePortaError 全量归因并脱敏', () => {
  const mappedCodes = [
    'UNAUTHORIZED',
    'INVALID_API_KEY',
    'NO_ENABLED_CHANNEL',
    'NO_MATCHING_CHANNEL',
    'CHANNEL_COOLDOWN',
    'BUDGET_EXCEEDED',
    'ALL_CANDIDATES_FAILED',
    'PREMATURE_EOF',
    'PROXY_CONNECT_FAILED',
    'PROXY_AUTH_FAILED',
    'UPSTREAM_RATE_LIMITED',
    'UPSTREAM_OVERLOADED',
    'UPSTREAM_UNAVAILABLE',
    'WORKSPACE_NOT_AUTHORIZED',
    'PATH_OUTSIDE_WORKSPACE',
    'PREIMAGE_CONFLICT',
    'TARGET_NOT_FOUND',
    'FILE_NOT_FOUND',
    'SAFE_MODE',
    'BRIDGE_UNAVAILABLE',
    'CORE_UNAVAILABLE',
    'CORE_RESTART_EXHAUSTED',
    'DIAGNOSTIC_DIALOG_BUSY',
    'SUPPORT_BUNDLE_BUSY',
    'SUPPORT_BUNDLE_EXPORT_FAILED',
  ];

  for (const code of mappedCodes) {
    const info = describePortaError(new Error(`Error invoking remote method 'porta:test': Error: ${code}`));
    assert.equal(info.code, code);
    assert.ok(info.title.length >= 4);
    assert.ok(info.actionHint.length >= 6);
  }

  // Stage 041: UPSTREAM_HTTP_* regex & expanded runtime catalog coverage
  assert.equal(extractPortaErrorCode(new Error('UPSTREAM_HTTP_429')), 'UPSTREAM_RATE_LIMITED');
  assert.equal(extractPortaErrorCode(new Error('UPSTREAM_HTTP_503')), 'UPSTREAM_OVERLOADED');
  assert.equal(extractPortaErrorCode(new Error('UPSTREAM_HTTP_502')), 'UPSTREAM_UNAVAILABLE');
  assert.equal(extractPortaErrorCode(new Error('UPSTREAM_HTTP_401')), 'INVALID_API_KEY');
  for (const runtimeCode of [
    'SESSION_BUSY',
    'NO_AVAILABLE_CHANNEL',
    'TTFT_TIMEOUT',
    'IDLE_TIMEOUT',
    'TOTAL_TIMEOUT',
    'BUDGET_HARD_STOP',
    'BUDGET_IN_FLIGHT',
    'STREAM_TOO_LARGE',
    'CREDENTIAL_UNAVAILABLE',
    'PROVIDER_UNREACHABLE',
    'INVALID_PROXY',
    'REDIRECT_DENIED',
    'DAEMON_RESTART',
  ]) {
    assert.equal(describePortaError(new Error(runtimeCode)).code, runtimeCode);
  }

  assert.equal(extractPortaErrorCode(new Error('[NO_ENABLED_CHANNEL] 没有已启用的渠道')), 'NO_ENABLED_CHANNEL');
  assert.equal(extractPortaErrorCode(new Error('HTTP 429 rate_limit_exceeded')), 'UPSTREAM_RATE_LIMITED');
  assert.equal(extractPortaErrorCode(new Error('HTTP 503 overloaded_error')), 'UPSTREAM_OVERLOADED');
  assert.equal(extractPortaErrorCode(new Error('connect ECONNREFUSED 127.0.0.1:18790')), 'CORE_UNAVAILABLE');
  assert.equal(extractPortaErrorCode(new Error('connect ETIMEDOUT 8.8.8.8:443')), 'NETWORK_UNREACHABLE');
  assert.equal(extractPortaErrorCode(new Error('SOCKS5 proxy 407 auth failed')), 'PROXY_AUTH_FAILED');

  // Fallback must redact secrets (keys, standalone Bearer, URL user:pass@, BOOT_TOKEN env) inside arbitrary errors
  const fakeKey = 'sk-' + 'proj-secret1234567890abcdefghijklmnop';
  const unknown = describePortaError(
    new Error(
      `Unexpected http://u1:pass987@127.0.0.1:7890 crash Bearer standalone-jwt-xyz HLHAYA_PORTA_BOOT_TOKEN=bootsecret123 ${fakeKey}`,
    ),
  );
  assert.equal(unknown.code, 'UNKNOWN_ERROR');
  assert.ok(!unknown.detail.includes('secret123456'), 'fallback error must redact API keys');
  assert.ok(!unknown.detail.includes('pass987'), 'fallback error must redact URL passwords');
  assert.ok(!unknown.detail.includes('standalone-jwt-xyz'), 'fallback error must redact standalone Bearer tokens');
  // Stage 042: web_fetch & document parser error codes + HTML/CSV Markdown conversion
  for (const code042 of [
    'WEB_FETCH_PRIVATE_BLOCKED',
    'WEB_FETCH_UNSUPPORTED_TYPE',
    'WEB_FETCH_TOO_LARGE',
    'WEB_FETCH_REDIRECT_LIMIT',
    'WEB_FETCH_UNAVAILABLE',
    'DOCUMENT_PARSE_FAILED',
    'DOCUMENT_TOO_LARGE',
    'DOCUMENT_UNSUPPORTED_FORMAT',
    'ZIP_BOMB_REJECTED',
  ]) {
    assert.equal(describePortaError(new Error(code042)).code, code042);
  }

  const html = `<!doctype html><html><head><title>Doc Title</title><script>evil()</script></head><body>
    <nav><a href="/home">NavLink</a></nav>
    <article>
      <h1>Chapter One</h1>
      <p>Hello <strong>Porta</strong>! Read <a href="/docs/guide">Guide</a> or <a href="javascript:alert(1)">Bad</a>.</p>
      <pre><code class="language-ts">const x = 1;</code></pre>
      <table><tr><th>Col</th><th>Val</th></tr><tr><td>A|B</td><td>42</td></tr></table>
    </article>
  </body></html>`;
  const extracted = extractReadableHtml(html, 'https://example.com/posts/1');
  assert.equal(extracted.title, 'Doc Title');
  assert.ok(!extracted.markdown.includes('evil()'));
  assert.ok(!extracted.markdown.includes('NavLink'));
  assert.ok(extracted.markdown.includes('# Chapter One'));
  assert.ok(extracted.markdown.includes('[Guide](https://example.com/docs/guide)'));
  assert.ok(!extracted.markdown.includes('javascript:'));
  assert.ok(extracted.markdown.includes('```ts\nconst x = 1;\n```'));
  assert.ok(extracted.markdown.includes('| A\\|B | 42 |'));

  const tbl = csvToMarkdownTable('name,note\n"Alice, Bob","x|y"\n');
  assert.equal(tbl.rowCount, 2);
  assert.ok(tbl.markdown.includes('| Alice, Bob | x\\|y |'));

  // Adversarial nested / unclosed HTML must execute in linear time without stack overflow or ReDoS
  const pathological = '<div>'.repeat(2000) + '<b><i>'.repeat(40) + 'SafeTail042' + '</i></b>'.repeat(40);
  const safePathRes = extractReadableHtml(pathological, 'https://example.com');
  assert.ok(safePathRes.markdown.includes('SafeTail042'));
});
