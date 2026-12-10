import assert from 'node:assert/strict';
import test from 'node:test';
import { describePortaError, extractPortaErrorCode } from '../dist/index.js';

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
  assert.ok(!unknown.detail.includes('bootsecret123'), 'fallback error must redact HLHAYA_PORTA_BOOT_TOKEN');
});
