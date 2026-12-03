import { configHome } from './files.js';
import { renderFile, paths, keepCodexProvider, validateChange } from './clients.js';
import {
  ConfigText,
  digest,
  hashText,
  nativeSource,
  requireSwitch,
  type CliOptions,
  type PreviewFile,
  type CliStash,
} from './surgical-config.js';
export type { CliId, CliChange, CliOptions, CliStash, Effort, PreviewFile } from './surgical-config.js';

export async function withCliManagementLock<T>(home: string, work: () => Promise<T>) {
  return (await configHome(home)).managementLock(work);
}
export async function inspectCliFiles(home: string, files: string[]) {
  requireSwitch(files.length <= 7 && new Set(files).size === files.length, 'INVALID_CLI_FILES');
  const source = await configHome(home);
  return Object.fromEntries(
    await Promise.all(files.map(async (file) => [file, digest(await source.read(file))] as const)),
  );
}
export async function prepareCliSwitch(input: CliOptions) {
  const { home, endpoint, token, changes, stashes = {} } = structuredClone(input);
  requireSwitch(
    /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(endpoint) &&
      Number(endpoint.split(':').at(-1)) <= 65535 &&
      /^porta-gw-[a-f0-9]{32,128}$/.test(token),
    'INVALID_GATEWAY_AUTHORITY',
  );
  requireSwitch(
    Array.isArray(changes) &&
      changes.length >= 1 &&
      changes.length <= 4 &&
      new Set(changes.map((c) => c.client)).size === changes.length,
    'INVALID_CLI_PROFILE',
  );
  for (const c of changes) validateChange(c);
  const homeFs = await configHome(home);
  const files: PreviewFile[] = [];
  const operations: { path: string; before: string | null; after: string | null }[] = [];
  for (const change of changes) {
    const saved = stashes[change.client];
    if (change.mode === 'native' && !saved) continue;
    if (saved)
      requireSwitch(
        saved.version === 1 &&
          saved.files &&
          Object.keys(saved.files).every((f) => paths[change.client].includes(f)),
        'CLI_STASH_CORRUPT',
      );
    let destinations = paths[change.client];
    if (change.client === 'opencode') {
      const [c, j] = destinations;
      const [jsonc, json] = await Promise.all([homeFs.read(c), homeFs.read(j)]);
      requireSwitch(jsonc === null || json === null, 'CLI_AMBIGUOUS_OPENCODE_CONFIG');
      destinations = [saved ? Object.keys(saved.files)[0] : json !== null ? j : c];
      requireSwitch(destinations[0] === c || destinations[0] === j, 'CLI_STASH_CORRUPT');
    }
    const updated: CliStash = { version: 1, files: {} };
    for (const relative of destinations) {
      const before = await homeFs.read(relative);
      const baseline = saved?.files[relative];
      if (!baseline && change.mode === 'gateway' && before && /porta-gw-[a-f0-9]{32,128}/i.test(before)) {
        throw Error('CLI_UNMANAGED_GATEWAY_TOKEN');
      }
      const origin = nativeSource(before, baseline);
      const doc = new ConfigText(origin ?? '');
      let after: string | null;
      if (change.mode === 'native') {
        if (relative === '.codex/config.toml') {
          keepCodexProvider(doc, endpoint);
          after = doc.text;
        } else after = origin;
        doc.edits.push({ key: '受管字段', before: 'Porta 接管', after: '还原原生配置' });
      } else {
        renderFile(doc, relative, change, homeFs.root, endpoint, token);
        after = doc.text;
        updated.files[relative] = {
          existed: origin !== null,
          originHash: digest(origin),
          appliedHash: hashText(after),
          undo: doc.undo,
        };
      }
      operations.push({ path: relative, before, after });
      files.push({
        client: change.client,
        path: relative,
        beforeSha256: digest(before),
        afterSha256: digest(after),
        edits: doc.edits,
      });
    }
    if (change.mode === 'native') delete stashes[change.client];
    else stashes[change.client] = updated;
  }
  let phase: 'ready' | 'applied' | 'rolled-back' | 'failed' = 'ready';
  async function transition(reverse: boolean) {
    if ((!reverse && phase === 'applied') || (reverse && phase === 'rolled-back')) return;
    requireSwitch(phase === (reverse ? 'applied' : 'ready'), 'CLI_PLAN_NOT_ACTIVE');
    const batch = reverse
      ? [...operations].reverse().map((f) => ({ path: f.path, before: f.after, after: f.before }))
      : operations;
    await homeFs.lock(async () => {
      requireSwitch(phase === (reverse ? 'applied' : 'ready'), 'CLI_PLAN_NOT_ACTIVE');
      for (const op of batch)
        requireSwitch(digest(await homeFs.read(op.path)) === digest(op.before), 'CLI_PREIMAGE_CHANGED');
      const applied: typeof batch = [];
      try {
        for (const op of batch) {
          await homeFs.write(op.path, op.before, op.after);
          applied.push(op);
        }
      } catch (error) {
        let conflict = false;
        for (const op of applied.reverse()) {
          try {
            await homeFs.write(op.path, op.after, op.before);
          } catch {
            conflict = true;
          }
        }
        if (conflict) {
          phase = 'failed';
          throw Error('CLI_COMPENSATION_CONFLICT');
        }
        throw error;
      }
      phase = reverse ? 'rolled-back' : 'applied';
    });
  }
  return { preview: { files }, stashes, apply: () => transition(false), rollback: () => transition(true) };
}
