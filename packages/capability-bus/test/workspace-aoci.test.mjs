import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import * as fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { CapabilityBus, workspaceAoci } from '../dist/index.js';

const cli =
  process.env.HLHAYA_PORTA_TEST_AOCI ??
  (process.platform === 'win32' ? 'E:/dev/tools/aoci-code/0.2.0-rc2/aoci.exe' : '/usr/bin/false');
const rootCache =
  process.env.HLHAYA_PORTA_TEST_ROOT ??
  (process.platform === 'win32' ? 'F:/dev/cache/hlhaya_porta/tests' : tmpdir());
async function setup(t) {
  await fs.mkdir(rootCache, { recursive: true });
  const root = await fs.mkdtemp(path.join(rootCache, '008-aoci-'));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const customer = path.join(root, 'customer'),
    peer = path.join(root, 'personal');
  await fs.mkdir(customer);
  await fs.mkdir(peer);
  const bus = await CapabilityBus.open(customer, path.join(root, 'snapshots'));
  return {
    customer,
    peer,
    probe: () => workspaceAoci(bus.workspace, 'ws-customer', cli, new AbortController().signal),
  };
}
// Include directories and links without following them. A new cache file is a failed read-only check.
async function snapshot(root, dir = root) {
  const result = {};
  for (const name of (await fs.readdir(dir)).sort()) {
    const full = path.join(dir, name),
      relative = path.relative(root, full),
      stat = await fs.lstat(full);
    if (stat.isSymbolicLink()) result[relative] = 'link:' + (await fs.readlink(full));
    else if (stat.isDirectory()) {
      result[relative] = 'dir';
      Object.assign(result, await snapshot(root, full));
    } else
      result[relative] = createHash('sha256')
        .update(await fs.readFile(full))
        .digest('hex');
  }
  return result;
}
test('巡检保留未接入、损坏和缺配置仓的完整文件清单与字节', async (t) => {
  const { customer, probe } = await setup(t);
  const metadata = path.join(customer, '.aoci');
  assert.equal((await probe()).status, 'not_indexed');
  await fs.mkdir(metadata);
  await fs.writeFile(path.join(customer, 'aoci.txt'), 'Original legacy index');
  await fs.writeFile(path.join(metadata, 'baseline.json'), '{"version":1,"files":{}}');
  const config = path.join(metadata, 'config.json');
  for (const content of [
    null,
    '{',
    '{}',
    '{"version":2,"index_path":"aoci.txt"}',
    '{"version":2,"locale":"en-US","index_path":"../external"}',
  ]) {
    if (content !== null) await fs.writeFile(config, content);
    const before = await snapshot(customer);
    assert.equal((await probe()).status, 'unavailable');
    assert.deepEqual(await snapshot(customer), before);
  }
  await fs.writeFile(config, JSON.stringify({ version: 2, locale: 'zh-CN', index_path: 'aoci.txt' }));
  await fs.writeFile(path.join(metadata, 'baseline.json'), 'broken');
  const before = await snapshot(customer);
  assert.equal((await probe()).status, 'unavailable');
  assert.deepEqual(await snapshot(customer), before);
});
test('巡检拒绝 .aoci 联接和跨仓硬链接的 config 或 baseline，两个仓的文件清单不变', async (t) => {
  const { customer, peer, probe } = await setup(t);
  const local = path.join(customer, '.aoci'),
    external = path.join(peer, '.aoci');
  await fs.mkdir(external);
  await fs.writeFile(
    path.join(external, 'config.json'),
    '{"version":2,"locale":"zh-CN","index_path":"aoci.txt"}',
  );
  await fs.writeFile(path.join(external, 'baseline.json'), '{"version":1,"files":{}}');
  await fs.writeFile(path.join(customer, 'aoci.txt'), 'index');
  await fs.symlink(external, local, process.platform === 'win32' ? 'junction' : 'dir');
  const unchanged = async () => {
    const before = await Promise.all([snapshot(customer), snapshot(peer)]);
    assert.equal((await probe()).errorCode, 'AOCI_UNSAFE_METADATA');
    assert.deepEqual(await Promise.all([snapshot(customer), snapshot(peer)]), before);
  };
  await unchanged();
  await fs.unlink(local);
  await fs.mkdir(local);
  for (const file of ['config.json', 'baseline.json']) {
    await fs.link(path.join(external, file), path.join(local, file));
    await unchanged();
    await fs.unlink(path.join(local, file));
    await fs.copyFile(path.join(external, file), path.join(local, file));
  }
});
