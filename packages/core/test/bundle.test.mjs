import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { mkdir, readdir, writeFile, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { startDaemon } from '../dist/index.js';
import { client, folder, policy, post, remove } from './util.mjs';

async function fixture(t) {
  const base = await folder(),
    home = join(base, 'home'),
    file = join(base, 'state.sqlite'),
    token = randomUUID();
  await mkdir(home);
  await writeFile(join(home, '.aider.conf.yml'), 'model: original # user\n');
  let daemon, http;
  const start = async () => {
    const resolve = async () => {
      throw Error('bundle must not resolve credentials');
    };
    daemon = await startDaemon({
      bootToken: token,
      databaseFile: file,
      gateway: new RelayGateway([], { ...policy, primaryChannelId: undefined, failoverQueue: [] }, resolve),
      switchboard: { home, resolve },
    });
    http = client(daemon.url, token);
  };
  await start();
  t.after(async () => {
    await daemon.close();
    await remove(base);
  });
  return {
    home,
    file,
    async restart() {
      await daemon.close();
      await start();
    },
    state: () => http('/api/switchboard/state'),
    post: (op, data) => http('/api/switchboard/' + op, post(data)),
  };
}
const channel = {
  id: 'studio',
  name: 'Private relay',
  protocol: 'openai-chat',
  baseUrl: 'http://127.0.0.1:17730/v1',
  models: ['fixture'],
  modelMapping: { alias: 'fixture' },
  enabled: true,
};
const group = {
  id: 'cohort',
  routing: 'order',
  stays: 'off',
  members: [{ channelId: 'studio', model: 'alias' }],
};
const profile = {
  name: 'Output',
  changes: [
    { client: 'continue', mode: 'gateway', model: 'group/cohort' },
    { client: 'aider', mode: 'native' },
  ],
};
const bundle = { version: 1, channels: [channel], groups: [group], profiles: [profile] };
test('migration imports a complete portable set into SQLite, without secrets, native files or partial writes', async (t) => {
  const f = await fixture(t);
  const native = await readFile(join(f.home, '.aider.conf.yml'));
  const act = (op, data) => f.post('bundle/' + op, data);
  const preview = async () => (await act('preview', { bundle })).data;
  const p = await preview();
  assert.deepEqual(p.conflicts, []);
  assert.deepEqual(p.needsCredentials, ['studio']);
  const db = new DatabaseSync(f.file);
  try {
    db.exec(
      "CREATE TRIGGER refuse_profiles BEFORE INSERT ON cli_switch_profiles BEGIN SELECT RAISE(ABORT,'fixture'); END;",
    );
    assert.notEqual((await act('apply', { previewId: p.previewId })).status, 200);
    for (const table of ['switch_groups', 'switch_channels', 'cli_switch_profiles'])
      assert.equal(db.prepare('SELECT count(*) n FROM ' + table).get().n, 0);
    assert.deepEqual((await f.state()).data.channels, []);
    db.exec('DROP TRIGGER refuse_profiles');
  } finally {
    db.close();
  }
  assert.deepEqual((await act('apply', { previewId: p.previewId })).data, { imported: true });
  assert.deepEqual((await act('export', {})).data, bundle);
  assert.equal((await act('apply', { previewId: p.previewId })).status, 409);
  assert.equal((await f.state()).data.clients.length, 6);
  const conflict = await preview();
  assert.ok(conflict.conflicts.includes('channel:studio'));
  assert.equal((await act('apply', { previewId: conflict.previewId })).status, 409);
  await f.restart();
  assert.deepEqual((await act('export', {})).data, bundle);
  assert.equal((await act('apply', { previewId: conflict.previewId })).status, 409);
  assert.deepEqual(await readFile(join(f.home, '.aider.conf.yml')), native);
  assert.ok(!(await readdir(f.home)).includes('.continue'));
  assert.ok(!(await readFile(f.file)).includes(Buffer.from('group/cohort')));
});
test('preview detects destination edits and rejects nonportable nested data before import', async (t) => {
  const f = await fixture(t),
    send = (b) => f.post('bundle/preview', { bundle: b });
  const p = (await send(bundle)).data;
  await f.post('channels', {
    ...Object.fromEntries(Object.entries(channel).filter(([key]) => key !== 'enabled')),
    id: 'extra',
  });
  assert.equal((await f.post('bundle/apply', { previewId: p.previewId })).status, 409);
  const empty = { version: 1, channels: [], groups: [], profiles: [] };
  for (const bad of [
    {
      ...bundle,
      profiles: [{ ...profile, changes: [{ client: 'aider', mode: 'native', apiKey: 'native-secret' }] }],
    },
    { ...bundle, channels: [{ ...channel, baseUrl: 'https://user:secret@example.org/v1' }] },
    { ...bundle, channels: [{ ...channel, baseUrl: 'https://example.org/v1?token=fixture' }] },
    { ...bundle, channels: [{ ...channel, name: 'sk-proj-fake-fixture' }] },
    { ...bundle, profiles: [{ name: 'F:\\user\\identity', changes: profile.changes }] },
    {
      ...empty,
      groups: [{ ...group, members: [{ channelId: 'extra', model: 'fixture', credentialRef: 'secret' }] }],
    },
    { ...bundle, channels: [channel, channel] },
  ])
    assert.equal((await send(bad)).status, 400);
  const missing = (await send({ ...empty, groups: [group] })).data;
  assert.ok(missing.conflicts.some((s) => s.startsWith('member:')));
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const expiring=(await send({...empty,channels:[channel]})).data;
  t.mock.timers.tick(300001);
  assert.equal((await f.post('bundle/apply',{previewId:expiring.previewId})).error.code,'BUNDLE_PREVIEW_EXPIRED');
  assert.deepEqual((await f.state()).data.groups, []);
});
