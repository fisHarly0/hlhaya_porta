import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import * as fs from 'node:fs/promises';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
const entry = import.meta.resolve('@hlhaya-porta/capability-bus');

function exists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    if (e.code === 'ESRCH') return false;
    throw e;
  }
}
async function eventually(check) {
  for (let i = 0; i < 150; i++) {
    const result = await check();
    if (result) return result;
    await delay(40);
  }
  assert.fail('验证超时');
}
const harness = `
  const {CapabilityBus,ManagedExecutors,runCheck}=await import(process.argv[1]);
  const [root,blobs,marker,stage]=process.argv.slice(2);
  const long='const fs=require("node:fs");fs.writeFileSync(process.argv[1],JSON.stringify([process.pid,process.ppid]));setInterval(()=>{},1000)';
  const bus=await CapabilityBus.open(root,blobs,[{id:'long',label:'test',program:process.execPath,args:['-e',long,marker]}]);
  await new ManagedExecutors().run({workspace:bus.workspace,signal:new AbortController().signal,
    attemptId:'attempt',instanceId:'instance',async onReady(owner){process.send(owner);if(stage==='ready')await new Promise(()=>{});},
    async authorize(_owner,signal){await runCheck(bus,'long',signal);}});
`;

for (const stage of ['ready', 'checking'])
  test('父进程突然退出后回收自有执行器 · ' + stage, async (t) => {
    const cache =
      process.env.HLHAYA_PORTA_TEST_ROOT ??
      (process.platform === 'win32' ? 'F:/dev/cache/hlhaya_porta/tests' : os.tmpdir());
    await fs.mkdir(cache, { recursive: true });
    const root = await fs.mkdtemp(path.join(cache, '005-exit-')),
      marker = path.join(root, 'owned.json');
    t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 5 }));
    const host = spawn(
      process.execPath,
      ['--input-type=module', '-e', harness, entry, root, path.join(root, 'blobs'), marker, stage],
      { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] },
    );
    const closed = once(host, 'close');
    t.after(() => {
      if (host.exitCode === null && host.signalCode === null) host.kill();
    });
    let err = '';
    host.stderr.on('data', (c) => {
      err += c;
    });
    const owner = await Promise.race([
      once(host, 'message').then(([m]) => m),
      closed.then(() => assert.fail(err)),
    ]);
    const children = [owner.pid];
    if (stage === 'checking')
      children.push(
        ...(await eventually(async () => {
          try {
            return JSON.parse(await fs.readFile(marker, 'utf8'));
          } catch {
            return null;
          }
        })),
      );
    for (const child of children) assert.ok(exists(child));
    host.kill('SIGKILL');
    await closed;
    await eventually(() => children.every((pid) => !exists(pid)));
  });
