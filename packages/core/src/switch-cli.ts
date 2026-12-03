import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import type { DatabaseSync } from 'node:sqlite';
import {
  inspectCliFiles,
  prepareCliSwitch,
  withCliManagementLock,
  type CliChange,
  type CliId,
  type CliStash,
  type PreviewFile,
} from '@hlhaya-porta/capability-bus';
import { switchCipher } from './switch-private.js';

type Stashes = Partial<Record<CliId, CliStash>>;
type State = { rev: number; homeId: string; token: string; settings: CliChange[] };
type Proof = Pick<PreviewFile, 'client' | 'path' | 'beforeSha256' | 'afterSha256'>;
type Intent = {
  id: string;
  rev: number;
  endpoint: string;
  next: State;
  stashes: Stashes;
  changes: CliChange[];
  files: Proof[];
};
type Plan = Awaited<ReturnType<typeof prepareCliSwitch>>;
const ids: CliId[] = ['codex', 'claude', 'gemini', 'opencode', 'continue', 'aider'];
const freshToken = () => 'porta-gw-' + randomBytes(32).toString('hex');
function check(ok: unknown, code: string): asserts ok {
  if (!ok) throw Error(code);
}
function clean(change: CliChange): CliChange {
  check(ids.includes(change.client) && ['native', 'gateway'].includes(change.mode), 'INVALID_CLI_CHANGE');
  if (change.mode === 'native') return { client: change.client, mode: 'native' };
  return {
    client: change.client,
    mode: 'gateway',
    model: change.model,
    ...(change.effort ? { effort: change.effort } : {}),
    ...(change.supportedReasoningLevels
      ? { supportedReasoningLevels: [...change.supportedReasoningLevels] }
      : {}),
  };
}
const profileName = (name: string) => {
  check(
    typeof name === 'string' &&
      name.length >= 1 &&
      name.length <= 78 &&
      name === name.trim() &&
      !/[\x00-\x1f\x7f]/.test(name) &&
      !/porta-gw-|sk-[a-z0-9]/i.test(name),
    'INVALID_PROFILE_NAME',
  );
  return name;
};
const proofs = (p: Plan): Proof[] =>
  p.preview.files.map(({ client, path, beforeSha256, afterSha256 }) => ({
    client,
    path,
    beforeSha256,
    afterSha256,
  }));
export async function openSwitchCli(db: DatabaseSync, dataDir: string, home: string) {
  await inspectCliFiles(home, []);
  const real = await realpath(home),
    stat = await lstat(real, { bigint: true });
  const homeId = createHash('sha256')
    .update(
      [process.platform === 'win32' ? real.toLowerCase() : real, stat.dev, stat.ino, stat.birthtimeNs].join(
        '\0',
      ),
    )
    .digest('hex');
  db.exec(
    'CREATE TABLE IF NOT EXISTS cli_switch_state (id INTEGER PRIMARY KEY CHECK(id=1), rev INTEGER NOT NULL, sealed BLOB NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS cli_config_stash (client TEXT PRIMARY KEY, sealed BLOB NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS cli_switch_profiles (name TEXT PRIMARY KEY, sealed BLOB NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS cli_switch_intent (id INTEGER PRIMARY KEY CHECK(id=1), nonce TEXT NOT NULL, recovering INTEGER NOT NULL DEFAULT 0, sealed BLOB NOT NULL)',
  );
  const select = db.prepare('SELECT rev,sealed FROM cli_switch_state WHERE id=1');
  const cipher = await switchCipher(dataDir, !!select.get());
  const initial: State = {
    rev: 0,
    homeId,
    token: freshToken(),
    settings: ids.map((client) => ({ client, mode: 'native' })),
  };
  db.prepare('INSERT OR IGNORE INTO cli_switch_state(id,rev,sealed) VALUES(1,0,?)').run(
    cipher.seal('state', initial),
  );
  let cached: State | undefined;
  function state() {
    const row = select.get();
    check(row, 'SWITCH_PRIVATE_STORE_INVALID');
    if (!cached || cached.rev !== row.rev) {
      const fresh = cipher.open<State>('state', row.sealed);
      check(
        fresh.rev === row.rev && fresh.homeId === homeId && /^porta-gw-[a-f0-9]{64}$/.test(fresh.token),
        'SWITCH_IDENTITY_MISMATCH',
      );
      const legacyIds = ids.slice(0, 4);
      const expected = fresh.settings.length === legacyIds.length ? legacyIds : ids;
      check(
        fresh.settings.length === expected.length &&
          expected.every((id) => fresh.settings.filter((c) => c.client === id).length === 1),
        'SWITCH_PRIVATE_STORE_INVALID',
      );
      for (const client of ids)
        if (!fresh.settings.some((s) => s.client === client)) fresh.settings.push({ client, mode: 'native' });
      cached = fresh;
    }
    return cached;
  }
  function stashes() {
    const out: Stashes = {};
    for (const row of db.prepare('SELECT client,sealed FROM cli_config_stash').all()) {
      const client = row.client as CliId;
      check(ids.includes(client), 'SWITCH_PRIVATE_STORE_INVALID');
      out[client] = cipher.open<CliStash>('stash/' + client, row.sealed);
    }
    return out;
  }
  function intent() {
    const row = db.prepare('SELECT nonce,sealed FROM cli_switch_intent WHERE id=1').get();
    if (!row) return undefined;
    const tx = cipher.open<Intent>('intent/' + row.nonce, row.sealed);
    check(
      tx.id === row.nonce && tx.next.homeId === homeId && tx.rev === state().rev,
      'SWITCH_PRIVATE_STORE_INVALID',
    );
    return tx;
  }
  function transaction(fn: () => void) {
    db.exec('BEGIN IMMEDIATE');
    try {
      fn();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  function settle(tx: Intent) {
    transaction(() => {
      check(state().rev === tx.rev && intent()?.id === tx.id, 'CLI_STATE_CHANGED');
      for (const id of ids) {
        if (tx.stashes[id])
          db.prepare('INSERT OR REPLACE INTO cli_config_stash(client,sealed) VALUES(?,?)').run(
            id,
            cipher.seal('stash/' + id, tx.stashes[id]),
          );
        else db.prepare('DELETE FROM cli_config_stash WHERE client=?').run(id);
      }
      db.prepare('UPDATE cli_switch_state SET rev=?,sealed=? WHERE id=1').run(
        tx.next.rev,
        cipher.seal('state', tx.next),
      );
      db.prepare('DELETE FROM cli_switch_intent WHERE id=1').run();
    });
    cached = undefined;
  }
  let blocked: Intent | undefined,
    observedRecovery: { id: string; token: string } | undefined,
    endpoint = '';
  function markRecovery(tx: Intent) {
    db.prepare('UPDATE cli_switch_intent SET recovering=1 WHERE nonce=?').run(tx.id);
    blocked = tx;
  }
  function activeToken() {
    const row = db.prepare('SELECT nonce FROM cli_switch_intent WHERE id=1 AND recovering=1').get();
    if (!row) {
      observedRecovery = undefined;
      return state().token;
    }
    if (observedRecovery?.id !== row.nonce) {
      const pending = intent();
      check(pending, 'SWITCH_PRIVATE_STORE_INVALID');
      observedRecovery = { id: pending.id, token: pending.next.token };
    }
    return observedRecovery!.token;
  }
  async function reconcile() {
    const tx = intent();
    if (!tx) {
      blocked = undefined;
      return;
    }
    markRecovery(tx);
    let observed: Record<string, string | null>;
    try {
      observed = await inspectCliFiles(
        home,
        tx.files.map((f) => f.path),
      );
    } catch {
      return;
    }
    if (tx.files.some((f) => observed[f.path] !== f.beforeSha256 && observed[f.path] !== f.afterSha256))
      return;
    const pending = tx.changes.filter((c) =>
      tx.files.some((f) => f.client === c.client && observed[f.path] !== f.afterSha256),
    );
    if (pending.length) {
      const mixed = stashes();
      for (const c of pending) {
        const nativeFiles = { ...mixed[c.client]?.files };
        for (const f of tx.files.filter((f) => f.client === c.client && observed[f.path] === f.afterSha256)) {
          const newFile = tx.stashes[c.client]?.files[f.path];
          if (newFile) nativeFiles[f.path] = newFile;
          else delete nativeFiles[f.path];
        }
        if (Object.keys(nativeFiles).length) mixed[c.client] = { version: 1, files: nativeFiles };
        else delete mixed[c.client];
      }
      try {
        const p = await prepareCliSwitch({
          home,
          endpoint: tx.endpoint,
          token: tx.next.token,
          changes: pending,
          stashes: mixed,
        });
        const expected = tx.files.filter((f) => pending.some((c) => c.client === f.client));
        check(
          p.preview.files.length === expected.length &&
            p.preview.files.every((f) =>
              expected.some((e) => e.path === f.path && e.afterSha256 === f.afterSha256),
            ),
          'CLI_RECOVERY_CONFLICT',
        );
        await p.apply();
      } catch {
        return;
      }
    }
    settle(tx);
    blocked = undefined;
  }
  state();
  await withCliManagementLock(home, async () => {
    await reconcile();
    if (blocked) return;
    transaction(() => {
      const stored = select.get()!;
      const old = cipher.open<State>('state', stored.sealed);
      if (old.settings.length === 4) {
        const migrated = state();
        db.prepare('UPDATE cli_switch_state SET sealed=? WHERE id=1 AND rev=?').run(
          cipher.seal('state', migrated),
          migrated.rev,
        );
      }
    });
  });
  let tail: Promise<unknown> = Promise.resolve(),
    enqueued = 0;
  function serial<T>(fn: () => Promise<T>) {
    enqueued++;
    const work = () =>
      withCliManagementLock(home, fn).catch((error: unknown) => {
        // 文件系统原始错误带路径。保留可排查的系统调用与 errno，不转发消息或文件内容。
        const e = error as NodeJS.ErrnoException & { errcode?: number };
        if (
          typeof e.syscall === 'string' &&
          typeof e.code === 'string' &&
          /^[a-z]{1,15}$/.test(e.syscall) &&
          /^E[A-Z0-9_]{1,26}$/.test(e.code)
        )
          throw Error('CLI_' + e.syscall.toUpperCase() + '_' + e.code);
        if (e.code === 'ERR_SQLITE_ERROR' && Number.isSafeInteger(e.errcode))
          throw Error('CLI_SQLITE_' + e.errcode);
        throw error;
      });
    const promise = tail.then(work, work).finally(() => {
      enqueued--;
    });
    tail = promise.catch(() => {});
    return promise;
  }
  async function ready() {
    await reconcile();
    check(!blocked, 'CLI_RECOVERY_CONFLICT');
  }
  const plans = new Map<
    string,
    { plan: Plan; changes: CliChange[]; rev: number; endpoint: string; expiry: number }
  >();
  let completed: { id: string; rev: number } | undefined;
  function clients() {
    return structuredClone(
      state().settings.map((c) => ({ ...c, ...(blocked ? { recovery: 'conflict' as const } : {}) })),
    );
  }
  type SavedProfile = { name: string; changes: CliChange[] };
  function profiles() {
    return db
      .prepare('SELECT name,sealed FROM cli_switch_profiles')
      .all()
      .map((row) => cipher.open<SavedProfile>('profile/' + row.name, row.sealed).name)
      .sort();
  }
  async function preview(changes: CliChange[]) {
    await ready();
    check(endpoint, 'CLI_GATEWAY_NOT_READY');
    check(
      Array.isArray(changes) && changes.length > 0 && changes.length <= ids.length,
      'INVALID_CLI_PROFILE',
    );
    const s = state(),
      safe = changes.map(clean),
      p = await prepareCliSwitch({ home, endpoint, token: s.token, changes: safe, stashes: stashes() });
    for (const [key, entry] of plans) if (entry.expiry <= Date.now()) plans.delete(key);
    if (plans.size >= 8) plans.delete(plans.keys().next().value!);
    const id = randomUUID();
    plans.set(id, { plan: p, changes: safe, rev: s.rev, endpoint, expiry: Date.now() + 5 * 60_000 });
    return { previewId: id, files: structuredClone(p.preview.files) };
  }
  async function publish(s: State, token: string, changes: CliChange[], plan?: Plan) {
    const next: State = {
      ...s,
      rev: s.rev + 1,
      token,
      settings: s.settings.map((prior) => changes.find((c) => c.client === prior.client) ?? prior),
    };
    const tx: Intent = {
      id: randomUUID(),
      rev: s.rev,
      endpoint,
      next,
      changes,
      stashes: plan?.stashes ?? stashes(),
      files: plan ? proofs(plan) : [],
    };
    transaction(() => {
      check(state().rev === s.rev && !intent(), 'CLI_STATE_CHANGED');
      db.prepare('INSERT INTO cli_switch_intent(id,nonce,sealed) VALUES(1,?,?)').run(
        tx.id,
        cipher.seal('intent/' + tx.id, tx),
      );
    });
    try {
      await plan?.apply();
    } catch (e) {
      if ((e as Error).message === 'CLI_COMPENSATION_CONFLICT') markRecovery(tx);
      else db.prepare('DELETE FROM cli_switch_intent WHERE nonce=?').run(tx.id);
      throw e;
    }
    try {
      settle(tx);
    } catch (e) {
      try {
        await plan?.rollback();
        db.prepare('DELETE FROM cli_switch_intent WHERE nonce=?').run(tx.id);
      } catch {
        markRecovery(tx);
        throw Error('CLI_RECOVERY_CONFLICT');
      }
      throw e;
    }
    plans.clear();
    completed = undefined;
  }
  return {
    token: activeToken,
    origin(value: string) {
      check(enqueued === 0, 'CLI_STATE_BUSY');
      check(
        /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(value) && Number(value.split(':').at(-1)) <= 65535,
        'INVALID_GATEWAY_AUTHORITY',
      );
      if (value !== endpoint) plans.clear();
      endpoint = value;
    },
    clients,
    profiles,
    exportProfiles(): SavedProfile[] {
      return db
        .prepare('SELECT name,sealed FROM cli_switch_profiles ORDER BY name')
        .all()
        .map((row) => cipher.open<SavedProfile>('profile/' + row.name, row.sealed));
    },
    insertProfile(profile: SavedProfile) {
      const name = profileName(profile.name);
      const key = cipher.lookup('profile', name);
      db.prepare('INSERT INTO cli_switch_profiles(name,sealed) VALUES(?,?)').run(
        key,
        cipher.seal('profile/' + key, { name, changes: profile.changes.map(clean) }),
      );
    },
    saveProfile: (name: string) =>
      serial(async () => {
        await ready();
        name = profileName(name);
        const s = state();
        transaction(() => {
          check(state().rev === s.rev && !intent(), 'CLI_STATE_CHANGED');
          const key = cipher.lookup('profile', name);
          db.prepare('INSERT OR REPLACE INTO cli_switch_profiles(name,sealed) VALUES(?,?)').run(
            key,
            cipher.seal('profile/' + key, { name, changes: s.settings }),
          );
          db.prepare('UPDATE cli_switch_state SET rev=?,sealed=? WHERE id=1').run(
            s.rev + 1,
            cipher.seal('state', { ...s, rev: s.rev + 1 }),
          );
        });
        plans.clear();
        completed = undefined;
        return profiles();
      }),
    preview: (changes: CliChange[]) => serial(() => preview(changes)),
    previewProfile: (name: string) =>
      serial(async () => {
        name = profileName(name);
        const key = cipher.lookup('profile', name),
          row = db.prepare('SELECT sealed FROM cli_switch_profiles WHERE name=?').get(key);
        check(row, 'PROFILE_NOT_FOUND');
        const profile = cipher.open<SavedProfile>('profile/' + key, row.sealed);
        check(profile.name === name, 'SWITCH_PRIVATE_STORE_INVALID');
        return preview(profile.changes);
      }),
    apply: (id: string, signal?:AbortSignal) =>
      serial(async () => {
        await ready();
        // Publish records an intent before touching files. Cancellation after that point must finish or compensate.
        signal?.throwIfAborted();
        const s = state();
        if (completed?.id === id && completed.rev === s.rev) return { clients: clients() };
        const entry = plans.get(id);
        check(
          entry && entry.expiry > Date.now() && entry.rev === s.rev && entry.endpoint === endpoint,
          'CLI_PREVIEW_EXPIRED',
        );
        await publish(s, s.token, entry.changes, entry.plan);
        completed = { id, rev: state().rev };
        return { clients: clients() };
      }),
    rotate: () =>
      serial(async () => {
        await ready();
        const s = state(),
          token = freshToken(),
          active = s.settings.filter((c) => c.mode === 'gateway');
        check(!active.length || endpoint, 'CLI_GATEWAY_NOT_READY');
        const p = active.length
          ? await prepareCliSwitch({ home, endpoint, token, changes: active, stashes: stashes() })
          : undefined;
        await publish(s, token, active, p);
        return { rotated: true, clients: clients() };
      }),
  };
}
