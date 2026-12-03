import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { startDaemon } from '@hlhaya-porta/core';
import { client, end, folder, frame, policy, post, remove, upstream } from './util.mjs';

const base = '/api/switchboard/';
async function fixture(t, withHostChannel = false, beforeResolve) {
  const dir = await folder(),
    home = join(dir, 'home'),
    token = randomUUID();
  await mkdir(home);
  let daemon,
    refuseErase = false,
    rejectAuth = false,
    capabilities = true,
    unresponsive = false;
  const vault = new Map(),
    erasures = [];
  const up = await upstream((res, b) => {
    if (unresponsive) return;
    if (rejectAuth) {
      res.writeHead(401);
      return res.end('sensitive provider error');
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (capabilities && b.tools && !b.messages.some((m) => m.role === 'tool')) {
      res.write(
        frame({
          tool_calls: [
            {
              index: 0,
              id: 'test-id',
              type: 'function',
              function: { name: 'porta_probe_echo', arguments: '{}' },
            },
          ],
        }),
      );
    } else if (capabilities && JSON.stringify(b.messages).includes('PORTA_PROBE_REASONING')) {
      res.write(frame({ content: '<think>one plus two</think>3' }));
    } else res.write(frame({ content: 'OK' }));
    end(res);
  });
  const resolve = async (ref) => {
    await beforeResolve?.();
    return vault.get(ref) ?? null;
  };
  async function start() {
    const host = withHostChannel
      ? [
          {
            id: 'Legacy.1',
            name: 'Legacy',
            enabled: true,
            noKey: true,
            priority: 1,
            protocol: 'openai-chat',
            baseUrl: up.url,
            credentialRef: 'unused',
            supportedModels: ['test'],
            timeouts: { ttftTimeoutMs: 180, idleChunkTimeoutMs: 180, totalTimeoutMs: 900 },
          },
        ]
      : [];
    const gw = new RelayGateway(host, { ...policy, primaryChannelId: undefined, failoverQueue: [] }, resolve);
    daemon = await startDaemon({
      bootToken: token,
      databaseFile: join(dir, 'data.sqlite'),
      gateway: gw,
      switchboard: {
        home,
        resolve,
        reservedCredentialRefs: ['switchboard/host'],
        erase: async (ref) => {
          erasures.push(ref);
          if (refuseErase) throw Error('test vault unavailable');
          vault.delete(ref);
        },
      },
    });
    return client(daemon.url, token);
  }
  let api = await start();
  t.after(async () => {
    try {
      await daemon.close();
      await up.close();
    } finally {
      await remove(dir);
    }
  });
  const input = {
    id: 'custom',
    name: 'Fixture',
    protocol: 'openai-chat',
    baseUrl: up.url,
    models: ['logical'],
    modelMapping: { logical: 'physical' },
  };
  return {
    input,
    up,
    vault,
    erasures,
    mutate: (path, payload) => api(base + path, post(payload)),
    state: async () => (await api(base + 'state')).data,
    unresponsive: (v) => {
      unresponsive = v;
    },
    refuse: (v) => {
      refuseErase = v;
    },
    authFail: (v) => {
      rejectAuth = v;
    },
    capabilities: (v) => {
      capabilities = v;
    },
    restart: async () => {
      await daemon.close();
      api = await start();
    },
  };
}

test('custom model alias, pinned capability round trip, unsupported capabilities, auth failure and persisted observations', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.mutate('channels', { ...f.input, id: 'host' })).status, 409);
  assert.equal((await f.mutate('channels', { ...f.input, baseUrl: 'http://192.168.1.1/v1' })).status, 400);
  assert.equal((await f.mutate('channels', { ...f.input, key: 'unaccepted' })).status, 400);
  assert.equal((await f.mutate('channels', f.input)).status, 200);
  const sample = () => f.mutate('channels/custom/probe', {});
  const result = (await sample()).data;
  assert.equal(result.connectivity, 'ok');
  assert.equal(result.tools, 'ok');
  assert.equal(result.reasoning, 'ok');
  assert.ok(result.ttftMs >= 0 && result.ttftMs !== null);
  assert.equal(f.up.requests.length, 4);
  assert.ok(f.up.requests.every((r) => r.model === 'physical' && r.max_completion_tokens <= 48));
  assert.ok(
    f.up.requests.some((r) => r.messages.some((m) => m.role === 'tool' && m.tool_call_id === 'test-id')),
  );
  await f.restart();
  assert.deepEqual((await f.state()).channels[0].probe, result);
  f.capabilities(false);
  const unsupported = (await sample()).data;
  assert.equal(unsupported.tools, 'unsupported');
  assert.equal(unsupported.reasoning, 'unsupported');
  f.authFail(true);
  const refused = (await sample()).data;
  assert.equal(refused.connectivity, 'failed');
  assert.equal(refused.diagnostic, 'UPSTREAM_HTTP_401');
  assert.equal(refused.tools, 'unknown');
  assert.equal(JSON.stringify(refused).includes('sensitive provider error'), false);
});

test('group references require explicit detach, disabled members survive restart, failed vault receipt reserves the id until erased', async (t) => {
  const f = await fixture(t);
  const receipt = (await f.mutate('channels', f.input)).data;
  f.vault.set(receipt.credentialRef, 'old test key');
  const group = {
    id: 'pinned',
    members: [{ channelId: 'custom', model: 'logical' }],
    routing: 'order',
    stays: 'auto',
  };
  assert.equal((await f.mutate('save-group', { group })).status, 200);
  assert.equal((await f.mutate('channels/custom/enabled', { enabled: false })).status, 200);
  await f.restart();
  assert.equal((await f.state()).channels[0].enabled, false);
  assert.equal((await f.mutate('channels/custom/probe', {})).status, 409);
  assert.deepEqual((await f.mutate('channels/custom/delete', {})).data, { deleted: false, groups: ['pinned'] });
  assert.equal(f.vault.size, 1);
  f.refuse(true);
  assert.equal((await f.mutate('channels/custom/delete', { detachGroups: ['pinned'] })).status, 503);
  assert.equal((await f.mutate('channels', f.input)).status, 409);
  assert.equal((await f.state()).channels[0].credentialRef, undefined);
  await f.restart();
  f.refuse(false);
  for (let i = 0; i < 80 && (await f.state()).channels.length; i++) await delay(100);
  assert.equal((await f.state()).channels.length, 0);
  assert.equal((await f.state()).groups.length, 0);
  assert.equal(f.vault.size, 0);
  const next = (await f.mutate('channels', f.input)).data;
  assert.notEqual(next.credentialRevision, receipt.credentialRevision);
});

test('changing endpoint clears its previous credential before publishing the new destination', async (t) => {
  const f = await fixture(t);
  await f.mutate('channels', f.input);
  f.vault.set('switchboard/custom', 'old test key');
  const edit = { ...f.input, baseUrl: f.input.baseUrl + '/other' };
  assert.equal((await f.mutate('channels/custom/edit', edit)).status, 200);
  assert.deepEqual(f.erasures, ['switchboard/custom']);
  assert.equal(f.vault.size, 0);
  assert.equal((await f.state()).channels[0].baseUrl, edit.baseUrl);
});

test('model discovery rechecks its destination after waiting for a credential', async (t) => {
  const waiting = Promise.withResolvers(), resume = Promise.withResolvers();
  const f = await fixture(t, false, () => { waiting.resolve(); return resume.promise; });
  await f.mutate('channels', f.input);
  const discovery = f.mutate('discover', { channelId: 'custom' });
  await waiting.promise;
  try {
    await f.mutate('channels/custom/edit', { ...f.input, baseUrl: f.input.baseUrl + '/replacement' });
    f.vault.set('switchboard/custom', 'replacement-secret');
  } finally {
    resume.resolve();
  }
  assert.equal((await discovery).status, 409);
  assert.equal(f.up.requests.length, 0);
});

test('a stalled static channel records a timeout without retrying a fallback and remains read-only', async (t) => {
  const f = await fixture(t, true);
  await f.mutate('channels', f.input);
  f.unresponsive(true);
  const attempt = await f.mutate('channels/Legacy.1/probe', {});
  assert.equal(attempt.status, 200);
  assert.equal(attempt.data.diagnostic, 'PROBE_TIMEOUT');
  assert.equal(attempt.data.tools, 'unknown');
  assert.equal(f.up.requests.length, 1);
  await f.restart();
  const state = await f.state();
  assert.deepEqual(state.channels.find((c) => c.id === 'Legacy.1').probe, attempt.data);
  assert.equal(state.channels.find((c) => c.id === 'custom').probe, undefined);
  assert.notEqual((await f.mutate('channels/Legacy.1/delete', {})).status, 200);
});
