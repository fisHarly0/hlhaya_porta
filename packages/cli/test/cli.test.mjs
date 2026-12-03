import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../dist/main.js';
test('CLI 不接受外站、SQL 或任意路由参数', async () => {
  assert.match(await run(['--help']), /team list/);
  await assert.rejects(run(['aoci', 'http://example.invalid']), /INVALID_COMMAND/);
  await assert.rejects(run(['ask', '--session', 'sqlite', 'x']), /INVALID_COMMAND/);
  await assert.rejects(run(['status', '--token', 'x']), /INVALID_COMMAND/);
});
