import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, readFile, realpath, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { spawn, execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { folder, remove, upstream, channel, policy, client, post, until, frame } from './util.mjs';

test(
  'bare Node artifact: protected handshake, health, authenticated create, kill and reopen',
  { timeout: 20000 },
  async (t) => {
    const dir = await folder(),
      db = path.join(dir, 'core.sqlite'),
      handshake = path.join(dir, 'runtime.json'),
      config = path.join(dir, 'relay.json');
    const up = await upstream((res) => {
      res.writeHead(200);
      res.write(frame({ content: 'already visible' }));
    });
    const processes = new Set();
    t.after(async () => {
      for (const child of processes)
        if (child.exitCode === null && child.signalCode === null) {
          const ended = once(child, 'exit');
          child.kill('SIGKILL');
          await ended;
        }
      await up.close();
      await remove(dir);
    });
    await writeFile(
      config,
      JSON.stringify({ channels: [channel('a', up.url)], policy, defaultModel: 'fixture' }),
    );
    const compiled = await realpath(
      fileURLToPath(new URL('./cli.js', import.meta.resolve('@hlhaya-porta/core'))),
    );
    const exe = process.platform === 'win32' ? 'D:/node.js/node.exe' : process.execPath;
    async function boot() {
      const env = {
        ...process.env,
        HLHAYA_PORTA_DB: db,
        HLHAYA_PORTA_CONFIG: config,
        HLHAYA_PORTA_HANDSHAKE: handshake,
        HLHAYA_PORTA_CREDENTIAL_TEST: 'fixture',
        HLHAYA_PORTA_PORT: '0',
      };
      delete env.HLHAYA_PORTA_BOOT_TOKEN;
      delete env.NODE_OPTIONS;
      delete env.NODE_PATH;
      const child = spawn(exe, [compiled], {
        cwd: dir,
        env,
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        windowsHide: true,
      });
      processes.add(child);
      const lines = createInterface({ input: child.stdout });
      const first = await Promise.race([
        once(lines, 'line').then(([line]) => line),
        once(child, 'exit').then(([code]) => {
          throw new Error('Startup exit ' + code);
        }),
      ]);
      const { listening } = JSON.parse(first),
        info = JSON.parse(await readFile(handshake, 'utf8'));
      assert.equal(info.pid, child.pid);
      assert.equal(listening, 'http://127.0.0.1:' + info.port);
      assert.ok(info.bootToken.length >= 32);
      return { child, url: listening, token: info.bootToken, api: client(listening, info.bootToken) };
    }
    const a = await boot();
    if (process.platform === 'win32') {
      const check = execFileSync(
        path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "$ErrorActionPreference='Stop'; $acl=[System.IO.File]::GetAccessControl($env:PORTA_TEST_HANDSHAKE); $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value; $rules=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])); if(!$acl.AreAccessRulesProtected -or $rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $sid){exit 1}",
        ],
        { env: { ...process.env, PORTA_TEST_HANDSHAKE: handshake }, windowsHide: true },
      );
      assert.equal(check.length, 0);
    }
    const health = await fetch(a.url + '/health');
    const healthJson = await health.json();
    assert.equal(health.status, 200);
    assert.equal(healthJson.data.status, 'ok');
    const created = await a.api('/api/sessions', post({ title: 'durable' }));
    assert.equal(created.status, 201);
    const id = created.data.id,
      input = { clientTurnId: randomUUID(), text: 'pending' };
    const r = (await a.api('/api/sessions/' + id + '/turns', post(input))).data.run;
    await until(async () => (await a.api('/api/sessions/' + id)).data.messages.at(-1).parts.length);
    const dead = once(a.child, 'exit');
    a.child.kill('SIGKILL');
    await dead;
    const b = await boot();
    assert.notEqual(a.token, b.token);
    assert.equal((await client(b.url, a.token)('/api/sessions')).status, 403);
    const data = (await b.api('/api/runs/' + r.runId)).data;
    assert.equal(data.status, 'interrupted');
    const inspection = new DatabaseSync(db, { readOnly: true });
    try {
      const attempt = JSON.parse(
        inspection.prepare('SELECT payload FROM usage_logs WHERE run_id=?').get(r.runId).payload,
      );
      assert.deepEqual(
        [attempt.status, attempt.errorCode, attempt.outputStarted, attempt.usage.billingUncertain],
        ['failed', 'DAEMON_RESTART', true, true],
      );
    } finally {
      inspection.close();
    }
    const detail = (await b.api('/api/sessions/' + id)).data;
    assert.equal(detail.activeRunId, undefined);
    assert.equal(detail.messages.at(-1).parts[0].text, 'already visible');
    const dedup = await b.api('/api/sessions/' + id + '/turns', post(input));
    assert.equal(dedup.status, 200);
    assert.equal(dedup.data.run.runId, r.runId);
    assert.equal(up.requests.length, 1);
    const exit = once(b.child, 'exit');
    b.child.send('shutdown');
    const [code] = await exit;
    assert.equal(code, 0);
    await assert.rejects(access(handshake), { code: 'ENOENT' });
    t.diagnostic(
      'bare ' +
        exe +
        ' ' +
        compiled +
        ' | health ' +
        health.status +
        ' | session ' +
        created.status +
        ' | restarted Run ' +
        data.status,
    );
  },
);
