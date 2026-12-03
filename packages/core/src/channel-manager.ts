import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type {
  ChannelProbe,
  RelayAttemptTelemetry,
  RelayChannelConfig,
  RoutingGroup,
} from '@hlhaya-porta/contracts';
import {
  channelSchema,
  presetUrl,
  type RelayGateway,
  type ProviderModel,
  type ResolvedPreset,
} from '@hlhaya-porta/relay-gateway';
import { ApiFault } from './store.js';
import { probeChannel } from './channel-probe.js';

export type ChannelRow = {
  config: RelayChannelConfig;
  preset: ResolvedPreset;
  models: ProviderModel[];
  revision: string;
  probe?: ChannelProbe;
};
export const channelIdInput = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
export const modelInput = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_./:@+~-]{0,199}$/);
const form = z.strictObject({
  id: channelIdInput,
  name: z.string().trim().min(1).max(128),
  mode: z.enum(['edit', 'create']).optional(),
  protocol: z.enum(['openai-chat', 'openai-responses', 'anthropic-messages', 'gemini-native']),
  baseUrl: z.string().max(2048),
  models: z.array(modelInput).min(1).max(256),
  modelMapping: z.record(modelInput, modelInput).optional(),
});
export function providerModel(id: string): ProviderModel {
  return { id, name: id, reasoning: false, supportedReasoningLevels: [] };
}
function parse<T>(schema: z.ZodType<T>, body: unknown) {
  const v = schema.safeParse(body);
  if (!v.success) throw new ApiFault(400, 'INVALID_REQUEST');
  return v.data;
}
const busy = () => new ApiFault(409, 'CHANNEL_CHANGE_PENDING');
const groupId = z.string().regex(/^[a-zA-Z0-9_-][\w.-]{0,99}$/);

export function customChannelRow(input: z.infer<typeof form>, enabled = true, priority = 100): ChannelRow {
  const url = presetUrl(input.baseUrl),
    baseUrl = url.href.replace(/\/+$/, '');
  const ids = [...new Set(input.models)];
  const mapping = input.modelMapping ?? {};
  if (
    Object.keys(mapping).length > 256 ||
    Object.keys(mapping).some((k) => ['constructor', 'prototype', '__proto__'].includes(k))
  )
    throw new ApiFault(400, 'INVALID_MODEL_MAPPING');
  const available = new Set([...ids, ...Object.keys(mapping)]);
  const endpoint = {
    'openai-chat': 'chat',
    'openai-responses': 'responses',
    'anthropic-messages': 'anthropic',
    'gemini-native': 'gemini',
  }[input.protocol];

  const row: ChannelRow = {
    revision: randomUUID(),
    config: {
      id: input.id,
      name: input.name,
      baseUrl,
      protocol: input.protocol,
      credentialRef: 'switchboard/' + input.id,
      priority: priority,
      enabled: enabled,
      managed: true,
      parseInlineThinkTag: true,
      optionalLocalKey: ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname),
      supportedModels: ids,
      modelMapping: mapping,
    },
    models: [...available].map(providerModel),
    preset: {
      id: input.id,
      name: input.name,
      regionId: 'custom',
      regionName: 'Custom',
      kind: 'relay',
      noKey: false,
      noList: false,
      listUrl: baseUrl + '/models',
      models: ids,
      catalog: [],
      headerHints: [],
      [endpoint]: baseUrl,
    },
  };
  channelSchema.parse(row.config);
  return row;
}

export class ChannelManager {
  private erasing = new Map<string, Promise<void>>();
  private probes = new Map<string, AbortController>();
  private recovery: NodeJS.Timeout;
  constructor(
    private db: DatabaseSync,
    private gw: RelayGateway,
    private rows: Map<string, ChannelRow>,
    private erase: ((ref: string) => Promise<void>) | undefined,
    private reserved: Set<string>,
    private log: (t: RelayAttemptTelemetry) => void,
  ) {
    db.exec(
      'CREATE TABLE IF NOT EXISTS switch_cleanup (id TEXT PRIMARY KEY, replacement TEXT); CREATE TABLE IF NOT EXISTS switch_probes(id TEXT PRIMARY KEY, signature TEXT NOT NULL, payload TEXT NOT NULL)',
    );
    this.recovery = setInterval(() => this.recover(), 5000);
    this.recovery.unref();
  }
  private recover() {
    for (const r of this.db.prepare('SELECT id FROM switch_cleanup').all())
      void this.finish(String(r.id)).catch(() => {});
  }
  async close() {
    clearInterval(this.recovery);
    for (const control of this.probes.values()) control.abort();
    await Promise.allSettled(this.erasing.values());
  }
  pending(id: string) {
    return !!this.db.prepare('SELECT 1 FROM switch_cleanup WHERE id=?').get(id);
  }
  ensureNew(id: string) {
    if (this.reserved.has('switchboard/' + id)) throw new ApiFault(409, 'RESERVED_CREDENTIAL');
    if (this.pending(id)) throw busy();
    if (this.gw.describeChannels().some((c) => c.id === id)) throw new ApiFault(409, 'DUPLICATE_CHANNEL');
  }
  private row(id: string) {
    const row = this.rows.get(id);
    if (!row) throw new ApiFault(404, 'MANAGED_CHANNEL_REQUIRED');
    if (this.pending(id)) throw busy();
    return row;
  }
  private save(row: ChannelRow, create = false) {
    channelSchema.parse(row.config);
    if (create)
      this.db
        .prepare('INSERT INTO switch_channels(id,payload) VALUES(?,?)')
        .run(row.config.id, JSON.stringify(row));
    else
      this.db
        .prepare('UPDATE switch_channels SET payload=? WHERE id=?')
        .run(JSON.stringify(row), row.config.id);
    if (create) this.gw.register(row.config);
    else this.gw.replaceManaged(row.config);
    this.rows.set(row.config.id, row);
  }
  private groupsFor(id: string) {
    return [...this.gw.groups.groups.values()].filter((g) => g.members.some((m) => m.channelId === id));
  }
  private begin(previous: ChannelRow, replacement: ChannelRow | null, groups: RoutingGroup[]) {
    if (!this.erase) throw new ApiFault(503, 'CREDENTIAL_ERASE_UNAVAILABLE');
    const id = previous.config.id;
    const guarded = { ...previous, revision: randomUUID(), config: { ...previous.config, enabled: false } };
    const changed = groups.map((g) => ({ ...g, members: g.members.filter((m) => m.channelId !== id) }));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare('INSERT INTO switch_cleanup VALUES(?,?)')
        .run(id, replacement ? JSON.stringify(replacement) : null);
      this.db.prepare('UPDATE switch_channels SET payload=? WHERE id=?').run(JSON.stringify(guarded), id);
      for (const g of changed) {
        if (g.members.length)
          this.db.prepare('UPDATE switch_groups SET payload=? WHERE id=?').run(JSON.stringify(g), g.id);
        else this.db.prepare('DELETE FROM switch_groups WHERE id=?').run(g.id);
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    this.probes.get(id)?.abort();
    this.gw.replaceManaged(guarded.config);
    this.rows.set(id, guarded);
    for (const g of changed) {
      if (g.members.length) this.gw.groups.save(g);
      else this.gw.groups.groups.delete(g.id);
    }
  }
  private finish(id: string): Promise<void> {
    const existing = this.erasing.get(id);
    if (existing) return existing;
    const run = this.settle(id).finally(() => this.erasing.delete(id));
    this.erasing.set(id, run);
    return run;
  }
  private async settle(id: string) {
    const pending = this.db.prepare('SELECT replacement FROM switch_cleanup WHERE id=?').get(id);
    if (!pending) return;
    if (!this.erase) throw new ApiFault(503, 'CREDENTIAL_ERASE_UNAVAILABLE');
    try {
      await this.erase('switchboard/' + id);
    } catch {
      throw new ApiFault(503, 'CREDENTIAL_ERASE_UNAVAILABLE');
    }
    const next =
      pending.replacement === null ? null : (JSON.parse(String(pending.replacement)) as ChannelRow);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (next)
        this.db.prepare('UPDATE switch_channels SET payload=? WHERE id=?').run(JSON.stringify(next), id);
      else this.db.prepare('DELETE FROM switch_channels WHERE id=?').run(id);
      this.db.prepare('DELETE FROM switch_cleanup WHERE id=?').run(id);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    if (next) {
      this.gw.replaceManaged(next.config);
      this.rows.set(id, next);
    } else {
      this.gw.removeManaged(id);
      this.rows.delete(id);
    }
  }
  async action(path: string, body: unknown) {
    const segments = path.split('/');
    if (segments[0] !== 'channels') throw new ApiFault(404, 'NOT_FOUND');
    if (segments.length !== 1 && segments.length !== 3) throw new ApiFault(404, 'NOT_FOUND');
    if (segments.length === 1 || segments[2] === 'edit') return this.configure(segments, body);
    const id = parse(segments[2] === 'probe' ? groupId : channelIdInput, segments[1]);
    if (segments[2] === 'delete') {
      const { detachGroups } = parse(
        z.strictObject({ detachGroups: z.array(groupId).max(512).optional() }),
        body,
      );
      if (this.pending(id)) {
        const r = this.db.prepare('SELECT replacement FROM switch_cleanup WHERE id=?').get(id);
        if (r?.replacement !== null) throw busy();
        await this.finish(id);
        return { deleted: true, groups: [] };
      }
      const row = this.row(id),
        linked = this.groupsFor(id),
        ids = linked.map((g) => g.id).sort();
      if (JSON.stringify(ids) !== JSON.stringify([...(detachGroups ?? [])].sort()))
        return { deleted: false, groups: ids };
      this.begin(row, null, linked);
      await this.finish(id);
      return { deleted: true, groups: [] };
    }
    if (segments[2] === 'probe') {
      parse(z.strictObject({}), body);
      return this.probe(id);
    }
    const row = this.row(id);
    if (segments[2] === 'enabled') {
      const { enabled } = parse(z.strictObject({ enabled: z.boolean() }), body);
      if (row.config.enabled !== enabled)
        this.save({ ...row, revision: randomUUID(), config: { ...row.config, enabled } });
      return { channelId: id };
    }
    throw new ApiFault(404, 'NOT_FOUND');
  }
  staticResult(channel: ReturnType<RelayGateway['describeChannels']>[number]): ChannelProbe | undefined {
    if (channel.managed) return undefined;
    const r = this.db
      .prepare('SELECT payload FROM switch_probes WHERE id=? AND signature=?')
      .get(channel.id, JSON.stringify(channel));
    return r ? (JSON.parse(String(r.payload)) as ChannelProbe) : undefined;
  }
  private async probe(id: string) {
    const channel = this.gw.describeChannels().find((c) => c.id === id);
    if (!channel) throw new ApiFault(404, 'UNKNOWN_CHANNEL');
    if (!channel.enabled || this.pending(id)) throw new ApiFault(409, 'CHANNEL_DISABLED');
    if (!channel.models[0]) throw new ApiFault(409, 'MODEL_REQUIRED');
    const row = this.rows.get(id);
    if (this.probes.has(id)) throw new ApiFault(409, 'PROBE_IN_PROGRESS');
    const control = new AbortController();
    this.probes.set(id, control);
    try {
      const probe = await probeChannel(this.gw, id, channel.models[0], {
        signal: control.signal,
        onAttempt: this.log,
        beforeSend: () => {
          if (this.rows.get(id)?.revision !== row?.revision) throw busy();
        },
      });
      if (this.rows.get(id)?.revision !== row?.revision) throw busy();
      if (!row) {
        this.db
          .prepare('INSERT OR REPLACE INTO switch_probes VALUES(?,?,?)')
          .run(id, JSON.stringify(channel), JSON.stringify(probe));
        return probe;
      }
      const updated = { ...this.row(id), probe };
      this.db.prepare('UPDATE switch_channels SET payload=? WHERE id=?').run(JSON.stringify(updated), id);
      this.rows.set(id, updated);
      return probe;
    } finally {
      this.probes.delete(id);
    }
  }
  private async configure(segments: string[], body: unknown) {
    const input = parse(form, body);
    const create = segments.length === 1;
    if ((input.mode && input.mode !== (create ? 'create' : 'edit')) || (!create && input.id !== segments[1]))
      throw new ApiFault(400, 'CHANNEL_ID_MISMATCH');
    if (create) this.ensureNew(input.id);
    const old = create ? undefined : this.row(input.id);
    const row = customChannelRow(input, old?.config.enabled, old?.config.priority);
    const available = new Set(row.models.map((m) => m.id));
    if (
      this.groupsFor(input.id).some((g) =>
        g.members.some((m) => m.channelId === input.id && !available.has(m.model)),
      )
    )
      throw new ApiFault(409, 'GROUP_MODEL_IN_USE');
    const needsErase =
      old && (old.config.baseUrl !== row.config.baseUrl || old.config.protocol !== input.protocol);
    if (needsErase) {
      this.begin(old, row, []);
      await this.finish(input.id);
    } else this.save(row, create);
    return { channelId: input.id, credentialRef: row.config.credentialRef, credentialRevision: row.revision };
  }
}
