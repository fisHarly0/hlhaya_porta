import test from 'node:test';
import assert from 'node:assert/strict';
import { switchCommand } from '../dist/switch.js';
test('命名快照与 CLI 切模只在确认后应用，配额仅查询', async () => {
  const calls = [],
    id = 'b246225e-db21-4368-a54a-35f5fa20a616';
  const request = async (route, body) => {
    calls.push([route, body]);
    return route.endsWith('/state')
      ? { groups: [], cooldowns: [], quotaWindows: [] }
      : { previewId: id, files: [] };
  };
  assert.deepEqual(await switchCommand(['quota'], request), { groups: [], cooldowns: [], windows: [] });
  await switchCommand(['cli-switch', 'codex', 'group/test', '--effort', 'high', '--yes'], request);
  await switchCommand(['profile', 'use', '写作', '--yes'], request);
  await assert.rejects(switchCommand(['cli-switch', 'unlisted', 'native'], request), /INVALID_COMMAND/);
  assert.deepEqual(
    calls.map((x) => x[0].split('/').at(-1)),
    ['state', 'preview-cli', 'apply-cli', 'preview-profile', 'apply-cli'],
  );
  assert.deepEqual(calls[2][1], { previewId: id });
});
