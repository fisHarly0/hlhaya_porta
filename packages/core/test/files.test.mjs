import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fixture, folder, remove, post, end, waitRun } from './util.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

test('同根重复授权保持 ID，同名目录换根后不继承旧会话授权', async (t) => {
  const f = await setup(t);
  await f.daemon.registerWorkspace(f.root);
  assert.deepEqual(
    (await f.api('/api/workspaces')).data.map((w) => w.workspaceId),
    [f.id, f.other],
  );
  const prior = (await f.api('/api/sessions', post({ workspacePath: f.root }))).data;
  assert.equal(prior.workspaceId, f.id);
  await rename(f.root, f.root + '-old');
  await mkdir(f.root);
  await writeFile(path.join(f.root, 'file.ts'), 'replacement');
  assert.deepEqual(
    (await f.api('/api/workspaces')).data.map((w) => w.workspaceId),
    [f.other],
  );
  await f.daemon.registerWorkspace(f.root);
  assert.equal((await f.call('readText', { relativePath: 'file.ts' })).status, 403);
  const fresh = (await f.api('/api/sessions', post({ workspacePath: f.root }))).data;
  assert.notEqual(fresh.workspaceId, prior.workspaceId);
  assert.equal(
    (await f.api('/api/sessions/' + prior.id + '/git/history')).error.code,
    'WORKSPACE_NOT_AUTHORIZED',
  );
  assert.equal(
    (await f.call('readText', { relativePath: 'file.ts' }, fresh.workspaceId)).data.text,
    'replacement',
  );
});
async function setup(t) {
  const parent = await folder();
  t.after(() => remove(parent));
  const root = path.join(parent, '工作区'),
    otherRoot = path.join(parent, '第二棵树');
  await mkdir(root);
  await mkdir(otherRoot);
  const f = await fixture(
    t,
    (res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      end(res);
    },
    { trustedRoots: [root, otherRoot] },
  );
  const listed = await f.api('/api/workspaces');
  assert.equal(listed.status, 200);
  const [one, two] = listed.data;
  assert.notEqual(one.workspaceId, two.workspaceId);
  async function call(op, payload, id = one.workspaceId) {
    return f.api('/api/workspaces/' + id + '/' + op, post(payload));
  }
  return { ...f, root, call, id: one.workspaceId, other: two.workspaceId };
}

test('授权文件 HTTP：原始 SHA、并发重发、CAS、单文件前像与三方修改', async (t) => {
  const f = await setup(t),
    relativePath = 'a.ts',
    file = path.join(f.root, relativePath);
  const original = Buffer.from('\uFEFFa\r\nb\r\n');
  await writeFile(file, original);
  const doc = await f.call('readText', { relativePath });
  assert.equal(doc.data.sha256, sha(original));
  assert.deepEqual(doc.data.encoding, {
    charset: 'utf-8',
    hasUtf8Bom: true,
    lineEnding: 'crlf',
    byteLength: original.length,
  });
  assert.deepEqual(Buffer.from(doc.data.sourceText, doc.data.encoding.charset), original);
  const mixed = '\uFEFFx\r\ny\rz\n';
  await writeFile(path.join(f.root, 'mixed.txt'), mixed);
  const exact = (await f.call('readText', { relativePath: 'mixed.txt' })).data;
  assert.equal(exact.sourceText, mixed);
  assert.equal(exact.encoding.lineEnding, 'mixed');
  assert.ok(exact.readonlyReason);
  assert.equal(doc.data.text, 'a\nb\n');
  assert.equal((await f.call('readText', { relativePath }, 'a'.repeat(64))).status, 403);
  assert.equal((await f.call('readText', { relativePath: '../outside' })).ok, false);
  const input = {
    relativePath,
    expectedSha256: doc.data.sha256,
    text: 'a\nnew\n',
    operationId: randomUUID(),
  };
  const receipts = await Promise.all([f.call('saveText', input), f.call('saveText', input)]);
  assert.deepEqual(receipts[0], receipts[1]);
  assert.equal(receipts[0].status, 200);
  const change = receipts[0].data;
  assert.equal(change.actor, 'manual-save');
  assert.equal(change.afterSha256, sha(await readFile(file)));
  assert.equal(
    (await f.call('saveText', { ...input, text: 'changed request' })).error.code,
    'IDEMPOTENCY_CONFLICT',
  );
  assert.equal(
    (await f.call('saveText', { ...input, operationId: randomUUID() })).error.code,
    'PREIMAGE_CONFLICT',
  );
  assert.equal((await f.call('fileChanges', { relativePath })).data.length, 1);
  const undo = { relativePath, changeId: change.id, operationId: randomUUID() };
  const after = await readFile(file);
  await writeFile(file, 'external');
  assert.equal((await f.call('undoFile', undo)).error.code, 'PREIMAGE_CONFLICT');
  assert.equal(await readFile(file, 'utf8'), 'external');
  await writeFile(file, after);
  assert.equal((await f.call('undoFile', undo)).data.actor, 'undo');
  assert.deepEqual(await readFile(file), original);
  assert.equal((await f.call('saveText', input)).data.id, change.id);
  // 模拟上次进程落盘后停在回执提交处，只通过后像对认，不能再改文件。
  const db = new DatabaseSync(f.databaseFile);
  try {
    db.prepare("UPDATE file_changes SET phase='prepared' WHERE operation=?").run(undo.operationId);
  } finally {
    db.close();
  }
  assert.equal((await f.call('undoFile', undo)).data.afterSha256, sha(original));
  assert.equal((await f.call('fileChanges', { relativePath })).data.length, 2);
});

test('浏览器 HTTP 选区绑定会话根及版本，重发已受理回合不重新读取已变文件', async (t) => {
  const f = await setup(t),
    relativePath = 'relay.ts',
    file = path.join(f.root, relativePath);
  const original = 'UNSELECTED_FIRST\nONLY_SELECTED\nUNSELECTED_LAST';
  await writeFile(file, original);
  const session = (await f.api('/api/sessions', post({ title: '引用范围', workspacePath: f.root }))).data.id;
  const selection = { workspaceId: f.id, relativePath, startLine: 2, endLine: 2, sha256: sha(original) };
  const turn = (p) => f.api('/api/sessions/' + session + '/turns', post(p));
  const input = { clientTurnId: randomUUID(), text: '说明这行', selections: [selection] };
  assert.equal((await turn({ ...input, selections: [{ ...selection, workspaceId: f.other }] })).status, 403);
  assert.equal((await turn({ ...input, selections: [{ ...selection, endLine: 9 }] })).ok, false);
  const accepted = await turn(input);
  assert.equal(accepted.status, 201);
  await waitRun(f.api, accepted.data.run.runId, 'completed');
  assert.equal(f.up.requests.length, 1);
  const messages = JSON.stringify(f.up.requests[0].messages);
  assert.match(messages, /ONLY_SELECTED/);
  assert.doesNotMatch(messages, /UNSELECTED/);
  await writeFile(file, 'new bytes');
  assert.equal((await turn(input)).data.deduplicated, true);
  assert.equal((await turn({ ...input, clientTurnId: randomUUID() })).ok, false);
  assert.equal(f.up.requests.length, 1);
});

test('同文件并发读台账、读原文和下一笔写入共用一次崩溃恢复', async (t) => {
  const f = await setup(t),
    relativePath = 'shared.ts',
    file = path.join(f.root, relativePath);
  await writeFile(file, 'before');
  const first = (
    await f.call('saveText', {
      relativePath,
      expectedSha256: sha('before'),
      text: 'manual',
      operationId: randomUUID(),
    })
  ).data;
  const db = new DatabaseSync(f.databaseFile);
  try {
    db.prepare("UPDATE file_changes SET phase='prepared' WHERE id=?").run(first.id);
  } finally {
    db.close();
  }
  const readOps = Array.from({ length: 16 }, (_, index) =>
    f.call(index % 2 ? 'fileChanges' : 'readText', { relativePath }),
  );
  const newWrite = f.call('saveText', {
    relativePath,
    expectedSha256: sha('manual'),
    text: 'approved',
    operationId: randomUUID(),
  });
  for (const res of await Promise.all([...readOps, newWrite]))
    assert.equal(res.ok, true, JSON.stringify(res.error));
  assert.equal(await readFile(file, 'utf8'), 'approved');
  const ledger = (await f.call('fileChanges', { relativePath })).data;
  assert.deepEqual(
    ledger.map((c) => c.afterSha256),
    [sha('approved'), sha('manual')],
  );
});

test('读取时磁盘对象变化保留 FILE_CHANGED，写入时相同变化返回 409 并保留外部字节', async (t) => {
  const f = await setup(t),
    relativePath = 'contended.ts',
    file = path.join(f.root, relativePath);
  const before = 'before',
    external = 'larger-content-from-another-writer';
  await writeFile(file, before);
  const handle = await open(file, 'r'),
    identity = await handle.stat({ bigint: true });
  const prototype = Object.getPrototypeOf(handle),
    original = prototype.read;
  await handle.close();
  let armed = true;
  t.mock.method(prototype, 'read', async function (...args) {
    const st = await this.stat({ bigint: true });
    if (armed && st.ino === identity.ino && st.dev === identity.dev) {
      armed = false;
      // Workspace has captured the identity and size but has not finished reading these bytes.
      await writeFile(file, external);
    }
    return original.apply(this, args);
  });
  const read = await f.call('readText', { relativePath });
  assert.equal(armed, false);
  assert.equal(read.error.code, 'FILE_CHANGED');
  await writeFile(file, before);
  armed = true;
  const write = await f.call('saveText', {
    relativePath,
    expectedSha256: sha(before),
    text: 'new',
    operationId: randomUUID(),
  });
  assert.equal(armed, false);
  assert.equal(write.status, 409);
  assert.equal(write.error.code, 'PREIMAGE_CONFLICT');
  assert.equal(await readFile(file, 'utf8'), external);
  assert.deepEqual((await f.call('fileChanges', { relativePath })).data, []);
});
