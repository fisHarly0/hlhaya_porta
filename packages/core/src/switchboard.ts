import { randomUUID } from 'node:crypto';
import type { BudgetBook } from './budget-book.js';
import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { z } from 'zod';
import type {
  RelayChannelConfig,
  RelayAttemptTelemetry,
  SwitchboardState,
  RoutingGroup,
  ReasoningEffort,
} from '@hlhaya-porta/contracts';
import {
  RelayGateway,
  providerPresets,
  resolvePreset,
  providerModels,
  readModelMetadata,
  syncModelMetadata,
  probeMagpieLocal,
  previewProviderImport,
  presetGatewayBase,
  groupSchema,
  type ProviderImportDraft,
  type ResolvedPreset,
  type ProviderModel,
  type CredentialResolver,
} from '@hlhaya-porta/relay-gateway';
import { ApiFault } from './store.js';
import { ChannelManager, channelIdInput, modelInput, providerModel, type ChannelRow } from './channel-manager.js';
import { openBundles } from './bundle.js';
import { openSwitchCli } from './switch-cli.js';
import { listenInference } from './inference-server.js';
const ident = channelIdInput;
const model = modelInput;
const level = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);
const empty = z.strictObject({});
const change = z.strictObject({
  client: z.enum(['codex', 'claude', 'gemini', 'opencode', 'continue', 'aider']),
  mode: z.enum(['native', 'gateway']),
  model: model.optional(),
  effort: level.optional(),
});
const profile = z.strictObject({ name: z.string().trim().min(1).max(64) });
function input<T>(s: z.ZodType<T>, b: unknown) {
  const v = s.safeParse(b);
  if (!v.success) throw new ApiFault(400, 'INVALID_REQUEST');
  return v.data;
}
const bad = (code: string, status = 400): never => {
  throw new ApiFault(status, code);
};
export type SwitchOptions = {
  home: string;
  resolve: CredentialResolver;
  erase?: (ref:string)=>Promise<void>;
  reservedCredentialRefs?: string[];
  port?: number;
  magpieOrigin?: string;
  metadataSource?: string;
};
export async function openSwitchboard(
  db: DatabaseSync,
  dir: string,
  gw: RelayGateway,
  options: SwitchOptions,
  log: (t: RelayAttemptTelemetry) => void,
  budgets: BudgetBook,
) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS switch_channels(id TEXT PRIMARY KEY,payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS switch_groups(id TEXT PRIMARY KEY,payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS switch_settings(id TEXT PRIMARY KEY,value TEXT NOT NULL)',
  );
  const cache = join(dir, 'models-dev.json'),
    cli = await openSwitchCli(db, dir, options.home);
  let metadata = await readModelMetadata(cache);
  const registered = new Map<string, ChannelRow>();
  for (const row of db.prepare('SELECT payload FROM switch_channels').all()) {
    const saved: ChannelRow = JSON.parse(String(row.payload));
    if(!saved.revision) {
      saved.revision=randomUUID();
      db.prepare('UPDATE switch_channels SET payload=? WHERE id=?').run(JSON.stringify(saved),saved.config.id);
    }
    gw.register(saved.config);
    registered.set(saved.config.id, saved);
  }
  for (const row of db.prepare('SELECT payload FROM switch_groups').all())
    gw.groups.save(JSON.parse(String(row.payload)));
  const groups = () => [...gw.groups.groups.values()];
  const simple = providerModel;
  function forChannel(c: string, m: string) {
    const r = registered.get(c),
      declared = r?.models.find((x) => x.id === m) ?? simple(m);
    for (const p of r?.preset.catalog ?? [c]) {
      const v = metadata.providers[p]?.[m];
      if (v) return v;
    }
    return declared;
  }
  function intersection(rows: ProviderModel[]) {
    return (
      rows[0]?.supportedReasoningLevels.filter((l) => rows.every((m) => m.supportedReasoningLevels.includes(l))) ??
      []
    );
  }
  const levels = (g: RoutingGroup) => intersection(g.members.map((m) => forChannel(m.channelId, m.model)));
  function models() {
    const out = new Map<string, ProviderModel>();
    for (const c of gw.describeChannels().filter((c) => c.enabled))
      for (const id of c.models) {
        if (!out.has(id)) out.set(id, forChannel(c.id, id));
      }
    for (const group of groups()) {
      const id = 'group/' + group.id,
        all = group.members.map((m) => forChannel(m.channelId, m.model));
      out.set(id, {
        id,
        name: id,
        reasoning: all.every((m) => m.reasoning),
        supportedReasoningLevels: intersection(all),
      });
    }
    return [...out.values()];
  }
  const savedPort = db.prepare("SELECT value FROM switch_settings WHERE id='port'").get();
  const server = await listenInference(
    { gateway: gw, token: cli.token, models, log },
    options.port ?? Number(savedPort?.value ?? 0),
  );
  try {
    cli.origin(server.origin);
    db.prepare("INSERT OR REPLACE INTO switch_settings VALUES ('port',?)").run(String(server.port));
  } catch (e) {
    await server.close();
    throw e;
  }
  const manager=new ChannelManager(db,gw,registered,options.erase,new Set(options.reservedCredentialRefs),log);
  const bundleAction=openBundles(db,gw,registered,manager,cli);
  const previews = new Map<string, { row: ProviderImportDraft; until: number }>();
  function state(): SwitchboardState {
    return {
      presets: providerPresets(),
      models: models(),
      channels: gw
        .describeChannels()
        .map((c) => ({
          ...c,
          credentialRef:manager.pending(c.id)?undefined:c.credentialRef,
          credentialRevision:registered.get(c.id)?.revision,
          probe:registered.get(c.id)?.probe ?? manager.staticResult(c),
          modelDetails: c.models.map((m) => forChannel(c.id, m)),
          presetId: registered.get(c.id)?.preset.id,
          regionId: registered.get(c.id)?.preset.regionId,
        })),
      groups: groups().map((g) => ({ ...g, supportedReasoningLevels: levels(g) })),
      cooldowns: [...gw.groups.cooldowns(), ...budgets.cooldowns()],
      quotaWindows:gw.groups.quotaWindows(),
      gateway: { origin: server.origin },
      clients: cli.clients(),
      profiles: cli.profiles(),
    };
  }
  function add(id: string, name: string, p: ResolvedPreset, ids: string[]) {
    manager.ensureNew(id);
    const protocol = p.chat
      ? 'openai-chat'
      : p.responses
        ? 'openai-responses'
        : p.anthropic
          ? 'anthropic-messages'
          : 'gemini-native';
    const baseUrl = presetGatewayBase(p, protocol);
    const config: RelayChannelConfig = {
      id,
      name,
      enabled: true,
      priority: 100,
      baseUrl,
      protocol,
      noKey: p.noKey,
      managed: true,
      localMagpie: p.id === 'magpie-local',
      supportedModels: ids,
      credentialRef: 'switchboard/' + id,
    };
    if (config.noKey && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseUrl).hostname))
      return bad('LOCAL_GATEWAY_REQUIRED');
    const row = { config, preset: p, models: ids.map(simple), revision:randomUUID() };
    db.prepare('INSERT INTO switch_channels VALUES(?,?)').run(id, JSON.stringify(row));
    try {
      gw.register(config);
    } catch (e) {
      db.prepare('DELETE FROM switch_channels WHERE id=?').run(id);
      throw e;
    }
    registered.set(id, row);
    return { channelId: id, credentialRef: p.noKey ? undefined : config.credentialRef, credentialRevision:row.revision };
  }
  function persistModels(row: ChannelRow, found: ProviderModel[]) {
    if(registered.get(row.config.id)!==row || manager.pending(row.config.id)) throw new ApiFault(409,'CHANNEL_CHANGED');
    const ids = found.map((m) => m.id);
    if (groups().some((g) => g.members.some((m) => m.channelId === row.config.id && !ids.includes(m.model))))
      return bad('GROUP_MODEL_IN_USE', 409);
    const next = { ...row, models: found, config: { ...row.config, supportedModels: ids } };
    db.prepare('UPDATE switch_channels SET payload=? WHERE id=?').run(JSON.stringify(next), row.config.id);
    gw.models(row.config.id, ids);
    registered.set(row.config.id, next);
  }
  async function action(path: string, b: unknown, signal?:AbortSignal) {
    if (path === 'budget/view') { input(empty,b); return budgets.view(); }
    if (path === 'budget/change') return budgets.change(b, (scope,id) => {
      if (scope === 'global') return id === '*';
      if (scope === 'group') return gw.groups.groups.has(id);
      return gw.describeChannels().some(c => c.id === id);
    });
    if(path.startsWith('bundle/')) return bundleAction(path,b);
    if (path === 'channels' || path.startsWith('channels/')) return manager.action(path,b);
    if (path === 'preview-import') {
      const { link } = input(z.strictObject({ link: z.string().max(16384) }), b);
      const { channel, secret } = previewProviderImport(link);
      if (secret) return bad('CREDENTIAL_BRIDGE_REQUIRED');
      for (const [id, p] of previews) if (p.until <= Date.now()) previews.delete(id);
      if (previews.size >= 64) previews.delete(previews.keys().next().value!);
      const previewId = randomUUID();
      previews.set(previewId, { row: channel, until: Date.now() + 300000 });
      return { previewId, channel };
    }
    if (path === 'add') {
      const v = input(
        z.strictObject({
          presetId: ident,
          regionId: ident.optional(),
          channelId: ident,
          name: z.string().trim().min(1).max(128).optional(),
          models: z.array(model).max(256).optional(),
        }),
        b,
      );
      const p = resolvePreset(v.presetId, v.regionId);
      return add(v.channelId, v.name ?? p.name, p, v.models ?? p.models);
    }
    if (path === 'confirm-import') {
      const { previewId } = input(z.strictObject({ previewId: z.uuid() }), b);
      const saved = previews.get(previewId);
      if (!saved || saved.until <= Date.now()) return bad('IMPORT_PREVIEW_EXPIRED', 409);
      const c = saved.row,
        original = c.presetId ? resolvePreset(c.presetId, c.regionId) : undefined;
      const endpoints = { chat: c.chat, responses: c.responses, anthropic: c.anthropic, gemini: c.gemini };
      const unchanged =
        original && Object.entries(endpoints).every(([k, v]) => v === original[k as keyof typeof endpoints]);
      const first = c.chat ?? c.responses ?? c.anthropic ?? c.gemini!;
      const p: ResolvedPreset = {
        ...endpoints,
        id: original?.id ?? c.id,
        name: c.name,
        regionId: original?.regionId ?? 'custom',
        regionName: original?.regionName ?? 'Custom',
        kind: original?.kind ?? 'relay',
        noKey: original?.noKey ?? false,
        noList: unchanged ? original.noList : false,
        listUrl: unchanged ? original.listUrl : first.replace(/\/$/, '') + '/models',
        models: c.models,
        catalog: c.catalog,
        headerHints: original?.headerHints ?? [],
      };
      const receipt = add(c.id, c.name, p, c.models);
      previews.delete(previewId);
      return receipt;
    }
    if (path === 'discover') {
      const { channelId } = input(z.strictObject({ channelId: ident }), b),
        row = registered.get(channelId);
      if (!row) return bad('MANAGED_CHANNEL_REQUIRED');
      if (!row.config.enabled || manager.pending(channelId)) return bad('CHANNEL_DISABLED', 409);
      const key = row.preset.noKey ? undefined : (await options.resolve(row.config.credentialRef)) ?? undefined;
      if (registered.get(channelId)?.revision !== row.revision || manager.pending(channelId))
        return bad('CHANNEL_CHANGED', 409);
      const preset = !key && row.config.optionalLocalKey ? { ...row.preset, id: 'custom-local', noKey: true } : row.preset;
      const found = await providerModels(preset, key, { metadata, signal: AbortSignal.timeout(15000) });
      persistModels(row, found);
      return { models: found };
    }
    if (path === 'sync-models') {
      input(empty, b);
      metadata = await syncModelMetadata(cache, { signal: AbortSignal.timeout(30000) }, options.metadataSource);
      return { count: Object.values(metadata.providers).reduce((n, v) => n + Object.keys(v).length, 0) };
    }
    if (path === 'probe-magpie') {
      input(empty, b);
      const data = await probeMagpieLocal(options.magpieOrigin, AbortSignal.timeout(5000));
      for (const row of registered.values()) {
        if (row.preset.id !== 'magpie-local' ||
            new URL(row.config.baseUrl).origin !== new URL(options.magpieOrigin ?? 'http://127.0.0.1:3425').origin)continue;
        persistModels(row,data.models);
        for (const model of data.models){
          const scoped=data.quotas.filter(q=>model.id.startsWith(q.providerId+'/') &&
            q.usedPercent!==undefined && q.resetsAt && Date.parse(q.resetsAt)>Date.now());
          const exhausted=scoped.filter(q=>q.usedPercent!>=90).sort((a,b)=>Date.parse(b.resetsAt!)-Date.parse(a.resetsAt!));
          const next=exhausted[0]??scoped.sort((a,b)=>Date.parse(a.resetsAt!)-Date.parse(b.resetsAt!))[0];
          if(next)gw.groups.quota({channelId:row.config.id,model:model.id},next.usedPercent!,Date.parse(next.resetsAt!));
        }
      }
      return { ...data, available: true };
    }
    if (path === 'save-group') {
      const { group } = input(z.strictObject({ group: groupSchema }), b);
      for (const m of group.members) {
        gw.resolvePin(m.channelId, m.model);
        if (m.effort && !forChannel(m.channelId, m.model).supportedReasoningLevels.includes(m.effort))
          return bad('UNSUPPORTED_EFFORT');
      }
      db.prepare('INSERT OR REPLACE INTO switch_groups VALUES(?,?)').run(group.id, JSON.stringify(group));
      return gw.saveGroup(group);
    }
    if (path === 'unrest') {
      const v = input(z.strictObject({ channelId:z.string().min(1).max(100), model: model.optional() }), b);
      if(!gw.describeChannels().some(c=>c.id===v.channelId))return bad('UNKNOWN_CHANNEL',404);
      gw.groups.unrest(v.channelId, v.model);
      return { cooldowns: [...gw.groups.cooldowns(), ...budgets.cooldowns()] };
    }
    if (path === 'unrest-all') {
      input(empty, b);
      for (const c of gw.groups.cooldowns()) gw.groups.unrest(c.channelId, c.model);
      return { cooldowns: [...gw.groups.cooldowns(), ...budgets.cooldowns()] };
    }
    if (path === 'rotate') {
      input(empty, b);
      return cli.rotate();
    }
    if (path === 'save-profile') return cli.saveProfile(input(profile, b).name);
    if (path === 'preview-profile') return cli.previewProfile(input(profile, b).name);
    if (path === 'apply-cli') return cli.apply(input(z.strictObject({ previewId: z.uuid() }), b).previewId,signal);
    if (path === 'preview-cli') {
      const { changes } = input(z.strictObject({ changes: z.array(change).min(1).max(6) }), b);
      return cli.preview(
        changes.map((c) => {
          if (c.mode === 'native') return { client: c.client, mode: c.mode };
          const entry = models().find((m) => m.id === c.model);
          if (!entry) return bad('MODEL_NOT_AVAILABLE');
          if (c.effort && !entry.supportedReasoningLevels.includes(c.effort)) return bad('UNSUPPORTED_EFFORT');
          return { ...c, supportedReasoningLevels: entry.supportedReasoningLevels };
        }),
      );
    }
    return bad('NOT_FOUND', 404);
  }
  return {
    state,
    async close(){ await Promise.all([manager.close(),server.close()]); },
    async action(path: string, b: unknown, signal?:AbortSignal) {
      try {
        return await action(path, b, signal);
      } catch (e) {
        if (e instanceof ApiFault) throw e;
        const msg = (e as Error)?.message;
        throw new ApiFault(
          400,
          typeof msg === 'string' && /^[A-Z][A-Z0-9_]{1,80}$/.test(msg) ? msg : 'SWITCHBOARD_FAILED',
        );
      }
    },
  };
}
