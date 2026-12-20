import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolveAociExecutable } from '../../../scripts/portable-paths.mjs';
import { git, sha } from './file-fixture.mjs';

const source = fileURLToPath(new URL('../../../', import.meta.url));
const cli = resolveAociExecutable() ?? 'aoci';
const formal = ['.aoci/config.json', '.aoci/baseline.json', 'aoci.txt', 'aoci.code.txt', 'aoci.meta.txt'];
export async function officialIndexHashes(root) {
  return Promise.all(formal.map(async (f) => sha(await fs.readFile(path.join(root, f)))));
}
export async function insightsFixture(dir, baseUrl) {
  const engineering = path.join(dir, 'personal'),
    customer = path.join(dir, 'customer');
  const snapshot = git(source, 'log', '-1', '--format=%H', '--', '.aoci/baseline.json');
  assert.match(snapshot, /^[0-9a-f]{40}$/);
  const archive = path.join(dir, 'baseline.tar');
  git(source, 'archive', '--format=tar', '--output', archive, snapshot);
  await fs.mkdir(engineering);
  execFileSync('tar', ['-xf', archive, '-C', engineering], { windowsHide: true });
  await fs.unlink(archive);
  git(engineering, 'init', '-b', 'main');
  git(engineering, 'add', '.');
  git(engineering, 'commit', '-m', 'Real indexed snapshot ' + snapshot);
  git(engineering, 'worktree', 'add', '-b', 'customer', customer, 'HEAD');
  const before = await officialIndexHashes(engineering);
  assert.deepEqual(await officialIndexHashes(customer), before);
  await fs.appendFile(path.join(customer, 'README.md'), '\nAOCI fixture drift\n');
  const pidLog = path.join(dir, 'fixture-rpc.ndjson');
  const program = fileURLToPath(
    new URL('../../../packages/capability-bus/test/extension-stdio-fixture.mjs', import.meta.url),
  );
  await fs.mkdir(path.join(dir, 'electron-user'));
  await fs.writeFile(
    path.join(dir, 'config.json'),
    JSON.stringify({
      trustedRoots: [engineering, customer],
      workspacePolicies: [{ root: customer, clientProjectIsolated: true }],
      aociExecutable: cli,
      channels: [
        {
          id: 'insights',
          name: 'Insights fixture',
          protocol: 'openai-chat',
          baseUrl,
          credentialRef: 'extension-ref',
          enabled: true,
          priority: 1,
          supportedModels: ['gpt-6-astra'],
        },
      ],
      mcpServers: [
        {
          id: 'fixture',
          label: '测试服务',
          transport: 'stdio',
          program: process.execPath,
          args: [program, pidLog],
          enabled: false,
          readOnlyTools: ['env_probe', 'list_cards'],
        },
      ],
      policy: {
        mode: 'failover',
        primaryChannelId: 'insights',
        failoverQueue: ['insights'],
        maxAttempts: 1,
        retryOnStatusCodes: [],
        circuitBreaker: { failureThreshold: 2, cooldownMs: 100, halfOpenMaxCalls: 1 },
      },
    }),
  );
  return { engineering, customer, before, snapshot, pidLog };
}
