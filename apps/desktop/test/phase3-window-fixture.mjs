import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { createPrivateTestDirectory } from '../../../scripts/test-private-directory.mjs';
import { isIsolatedFromRealProfile, resolveTestRoot } from '../../../scripts/portable-paths.mjs';

export async function phase3WindowFixture(t, label) {
  const root = path.resolveresolveTestRoot("tests");
  assert.ok(isIsolatedFromRealProfile(root), 'test root must be isolated from host home');
  await fs.mkdir(root, { recursive: true });
  const dir = createPrivateTestDirectory(root, 'phase3-' + label + '-');
  const home = path.join(dir, 'cli-home'),
    workspace = path.join(dir, 'workspace');
  const isolated = {
    HOME: home,
    USERPROFILE: home,
    APPDATA: path.join(home, 'Roaming'),
    LOCALAPPDATA: path.join(home, 'Local'),
    CODEX_HOME: path.join(home, '.codex'),
    XDG_CONFIG_HOME: path.join(home, '.config'),
    TEMP: path.join(dir, 'temp'),
    TMP: path.join(dir, 'temp'),
    HLHAYA_PORTA_CLI_HOME: home,
  };
  const previous = new Map(Object.keys(isolated).map((k) => [k, process.env[k]]));
  t.after(async () => {
    for (const [name, value] of previous)
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 160 });
  });
  await Promise.all(
    [...new Set([...Object.values(isolated), workspace])].map((p) => fs.mkdir(p, { recursive: true })),
  );
  Object.assign(process.env, isolated);
  const config = (extra) =>
    fs.writeFile(
      path.join(dir, 'config.json'),
      JSON.stringify({
        trustedRoots: [workspace],
        cliConfigHome: home,
        channels: [],
        policy: {
          mode: 'failover',
          failoverQueue: [],
          retryOnStatusCodes: [503],
          maxAttempts: 1,
          circuitBreaker: { cooldownMs: 100, failureThreshold: 2, halfOpenMaxCalls: 1 },
        },
        ...extra,
      }),
    );
  return { dir, home, workspace, config };
}
