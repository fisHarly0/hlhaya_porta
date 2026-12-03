import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { fixture, folder, remove, post, frame, end, until, waitRun } from './util.mjs';
import { Store } from '@hlhaya-porta/core';
const send = (res, content) => {
  res.writeHead(200);
  res.write(frame({ content }));
  end(res);
};
function tool(res, id, name, args) {
  res.writeHead(200);
  res.write(frame({ tool_calls: [{ id, index: 0, function: { name, arguments: JSON.stringify(args) } }] }));
  res.end(
    'data: ' +
      JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) +
      '\n\ndata: [DONE]\n\n',
  );
}
const input = (text) => ({ clientTurnId: randomUUID(), text });
test('approval exactly once, Send Now enters the next step, ordinary input starts after completion', async (t) => {
  const root = await folder();
  t.after(() => remove(root));
  const dst = path.join(root, 'approved.txt');
  const { api, up } = await fixture(
    t,
    (res, body, n) => {
      if (n === 1)
        return tool(res, 'file-1', 'propose_file', {
          file: 'approved.txt',
          replacement: 'once',
          expectedHash: null,
        });
      send(res, 'answer-' + n);
    },
    { trustedRoots: [root] },
  );
  const s = (await api('/api/sessions', post({ workspacePath: root }))).data,
    base = '/api/sessions/' + s.id;
  const first = (await api(base + '/turns', post(input('first')))).data.run;
  const a = await until(async () => (await api(base)).data.pendingApprovals[0]);
  assert.equal((await api('/api/runs/' + first.runId)).data.status, 'waiting_approval');
  assert.match(a.payload.diff, /\+once/);
  await assert.rejects(fs.access(dst));
  const inject = { ...input('priority note'), sendNow: true },
    normal = input('ordinary');
  const q = (await api(base + '/queue', post(inject))).data;
  assert.equal((await api(base + '/queue', post(inject))).data.id, q.id);
  assert.equal((await api(base + '/queue', post({ ...inject, text: 'conflict' }))).status, 409);
  await api(base + '/queue', post(normal));
  await Promise.all([
    api('/api/approvals/' + a.id + '/decision', post({ approve: true })),
    api('/api/approvals/' + a.id + '/decision', post({ approve: true })),
  ]);
  await waitRun(api, first.runId, 'completed');
  await until(async () => (await api(base)).data.runs.filter((r) => r.status === 'completed').length === 2);
  assert.equal(await fs.readFile(dst, 'utf8'), 'once');
  assert.equal((await api('/api/approvals/' + a.id)).data.status, 'applied');
  assert.equal(up.requests.length, 3);
  assert.equal(up.requests[1].messages.at(-1).content, 'priority note');
  assert.equal(up.requests[1].messages.find((m) => m.role === 'tool').tool_call_id, 'file-1');
  assert.equal(up.requests[2].messages.at(-1).content, 'ordinary');
  assert.equal((await api(base + '/queue')).data.length, 0);
});
for (const outcome of ['stop', 'error'])
  test(outcome + ' holds every unconsumed input, held entries do not block ordinary turns', async (t) => {
    let parked;
    const { api, up } = await fixture(t, (res, _, n) => {
      if (n > 1) return send(res, 'done');
      parked = res;
      res.writeHead(200);
      res.write(frame({ content: 'partial' }));
    });
    const s = (await api('/api/sessions', post())).data,
      base = '/api/sessions/' + s.id;
    const a = (await api(base + '/turns', post(input('current')))).data.run;
    await until(() => parked);
    const keep = (await api(base + '/queue', post({ ...input('later'), sendNow: true }))).data;
    const drop = (await api(base + '/queue', post(input('drop')))).data;
    if (outcome === 'stop') await api('/api/runs/' + a.runId + '/cancel', post());
    else {
      parked.end();
      await waitRun(api, a.runId, 'interrupted');
    }
    assert.deepEqual(
      (await api(base + '/queue')).data.map((q) => q.held),
      [true, true],
    );
    assert.equal(up.requests.length, 1);
    const next = (await api(base + '/turns', post(input('fresh')))).data.run;
    await waitRun(api, next.runId, 'completed');
    assert.equal(up.requests.length, 2);
    assert.equal(up.requests[1].messages.at(-1).content, 'fresh');
    await api(base + '/queue/' + drop.id + '/remove', post());
    const resume = await api(base + '/queue/' + keep.id + '/resume', post());
    await waitRun(api, resume.data.runId, 'completed');
    assert.equal(up.requests.length, 3);
    assert.equal((await api(base + '/queue')).data.length, 0);
  });
test('restart holds ordinary and Send Now entries and closes pending approvals', async (t) => {
  const dir = await folder(),
    file = path.join(dir, 'data.sqlite');
  let db = new Store(file);
  t.after(async () => {
    db.close();
    await remove(dir);
  });
  const s = db.create('test', 'fixture'),
    r = db.accept(s.id, input('initial')).run;
  db.workflow.enqueue(s.id, randomUUID(), 'one', true);
  db.workflow.enqueue(s.id, randomUUID(), 'two', false);
  const a = db.workflow.propose(r, 'check', {
    kind: 'shell-exec',
    root: dir,
    profile: { id: 'version', label: 'version', program: process.execPath, args: ['--version'] },
  });
  db.close();
  db = new Store(file);
  assert.equal(db.run(r.runId).status, 'interrupted');
  assert.equal(db.workflow.approval(a.id).status, 'failed');
  assert.ok(db.workflow.list(s.id).every((q) => q.held));
  assert.equal(db.workflow.next(s.id), undefined);
  assert.equal(db.accept(s.id, input('fresh')).run.status, 'running');
});
test('lazy tool schema is visible only in the next model request; unknown workspace has no tools', async (t) => {
  const root = await folder();
  t.after(() => remove(root));
  const skills = path.join(root, '.agents/skills/format');
  await fs.mkdir(skills, { recursive: true });
  await fs.writeFile(path.join(skills, 'SKILL.md'), '# format guide');
  const { api, up } = await fixture(
    t,
    (res, body, n) => {
      if (n === 1) return tool(res, 'search', 'search_capabilities', { query: 'format' });
      if (n === 2) return tool(res, 'read', 'read_skill', { name: 'format' });
      send(res, 'done');
    },
    { trustedRoots: [root] },
  );
  const s = (await api('/api/sessions', post({ workspacePath: root }))).data;
  const r = (await api('/api/sessions/' + s.id + '/turns', post(input('search')))).data.run;
  await waitRun(api, r.runId, 'completed');
  assert.ok(!up.requests[0].tools.some((t) => t.function.name === 'read_skill'));
  assert.ok(up.requests[1].tools.some((t) => t.function.name === 'read_skill'));
  assert.match(up.requests[2].messages.at(-1).content, /format guide/);
  const untrusted = (await api('/api/sessions', post({ workspacePath: path.dirname(root) }))).data;
  assert.equal((await api('/api/sessions/' + untrusted.id + '/git/history')).status, 403);
  const noTools = (await api('/api/sessions/' + untrusted.id + '/turns', post(input('hi')))).data.run;
  await waitRun(api, noTools.runId, 'completed');
  assert.equal(up.requests.at(-1).tools, undefined);
});
test('approved command runs once, rejected command remains unexecuted; Git API uses the bound root', async (t) => {
  const root = await folder();
  t.after(() => remove(root));
  const { execFileSync } = await import('node:child_process');
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        '-c',
        'commit.gpgSign=false',
        ...args,
      ],
      { cwd: root, stdio: 'pipe', windowsHide: true },
    );
  git('init', '-b', 'main');
  await fs.writeFile(path.join(root, 'note.txt'), 'file');
  git('add', 'note.txt');
  git('commit', '-m', 'initial');
  const { api, up } = await fixture(
    t,
    (res, body, n) => {
      if (n === 1 || n === 2) return tool(res, 'cmd', 'propose_check', { profileId: 'version' });
      send(res, 'done');
    },
    {
      trustedRoots: [root],
      checkProfiles: [{ id: 'version', label: '版本检查', program: process.execPath, args: ['--version'] }],
    },
  );
  const s = (await api('/api/sessions', post({ workspacePath: root }))).data,
    base = '/api/sessions/' + s.id;
  const graph = await api(base + '/git/history?limit=1');
  assert.equal(graph.data.nodes[0].subject, 'initial');
  const detail = await api(base + '/git/commits/' + graph.data.headSha);
  assert.equal(detail.data.files[0].path, 'note.txt');
  for (const allow of [false, true]) {
    const r = (await api(base + '/turns', post(input('check ' + allow)))).data.run;
    const a = await until(async () => (await api(base)).data.pendingApprovals[0]);
    assert.deepEqual(a.payload.args, ['--version']);
    const before = up.requests.length;
    await api('/api/approvals/' + a.id + '/decision', post({ approve: allow }));
    if (!allow) {
      await waitRun(api, r.runId, 'interrupted');
      assert.equal(up.requests.length, before);
    } else {
      await waitRun(api, r.runId, 'completed');
      assert.match(
        up.requests.at(-1).messages.at(-1).content,
        new RegExp(process.version.replaceAll('.', '\\.')),
      );
    }
  }
});
