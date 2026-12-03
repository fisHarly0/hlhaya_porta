import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { ConfigBundle, BundlePreview, SwitchboardCliChange } from '@hlhaya-porta/contracts';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { ApiFault } from './store.js';
import { configBundleInput } from './bundle-input.js';
import { ChannelManager, customChannelRow, type ChannelRow } from './channel-manager.js';
import type { openSwitchCli } from './switch-cli.js';

type CLI = Awaited<ReturnType<typeof openSwitchCli>>;
function fail(code: string, status = 400): never {
  throw new ApiFault(status, code);
}
function portableProfile(c: SwitchboardCliChange): SwitchboardCliChange {
  return c.mode === 'native'
    ? { client: c.client, mode: c.mode }
    : {
        client: c.client,
        mode: c.mode,
        model: c.model,
        ...(c.effort ? { effort: c.effort } : {}),
      };
}
export function openBundles(
  db: DatabaseSync,
  gw: RelayGateway,
  rows: Map<string, ChannelRow>,
  manager: ChannelManager,
  cli: CLI,
) {
  const plans = new Map<string, { bundle: ConfigBundle; stamp: string; until: number }>();
  const groups = () => [...gw.groups.groups.values()];
  function exportBundle(): ConfigBundle {
    const result = {
      version: 1,
      channels: [...rows.values()].map(({ config: c }) => {
        if (manager.pending(c.id)) fail('BUNDLE_CHANNEL_PENDING', 409);
        return {
          id: c.id,
          name: c.name,
          protocol: c.protocol,
          baseUrl: c.baseUrl,
          enabled: c.enabled,
          models: [...(c.supportedModels ?? [])],
          ...(c.modelMapping ? { modelMapping: { ...c.modelMapping } } : {}),
        };
      }),
      groups: groups().map((g) => ({
        id: g.id,
        routing: g.routing,
        stays: g.stays,
        members: g.members.map((m) => ({
          channelId: m.channelId,
          model: m.model,
          ...(m.effort ? { effort: m.effort } : {}),
        })),
      })),
      profiles: cli.exportProfiles().map((p) => ({ name: p.name, changes: p.changes.map(portableProfile) })),
    };
    const parsed = configBundleInput.safeParse(result);
    return parsed.success ? parsed.data : fail('BUNDLE_NOT_PORTABLE');
  }
  // All checks and publication below are synchronous on Core's SQLite writer. Bind the preview
  // to current destination identities so deleting and recreating a same-named channel is a change.
  function stamp() {
    return createHash('sha256')
      .update(
        JSON.stringify([
          gw.describeChannels(),
          [...rows].map(([k, r]) => [k, r.revision]),
          groups(),
          cli.exportProfiles(),
          db.prepare('SELECT id FROM switch_cleanup ORDER BY id').all(),
        ]),
      )
      .digest('hex');
  }
  function conflicts(b: ConfigBundle) {
    const result = new Set<string>();
    const available = new Map(gw.describeChannels().map((c) => [c.id, c.models]));
    const modelIds = new Set([...available.values()].flat());
    const groupIds = new Set(groups().map((g) => g.id)),
      profiles = new Set(cli.profiles());
    for (const c of b.channels) {
      try {
        manager.ensureNew(c.id);
      } catch {
        result.add('channel:' + c.id);
      }
      const ids = [...new Set([...c.models, ...Object.keys(c.modelMapping ?? {})])];
      available.set(c.id, ids);
      ids.forEach((m) => modelIds.add(m));
    }
    for (const g of b.groups) {
      if (groupIds.has(g.id)) result.add('group:' + g.id);
      groupIds.add(g.id);
      for (const m of g.members)
        if (!available.get(m.channelId)?.includes(m.model))
          result.add('member:' + g.id + '/' + m.channelId + '/' + m.model);
    }
    for (const g of groupIds) modelIds.add('group/' + g);
    for (const p of b.profiles) {
      if (profiles.has(p.name)) result.add('profile:' + p.name);
      for (const c of p.changes)
        if (c.mode === 'gateway' && !modelIds.has(c.model!)) result.add('model:' + p.name + '/' + c.model);
    }
    return [...result];
  }
  function preview(b: ConfigBundle): BundlePreview {
    for (const [id, p] of plans) if (p.until <= Date.now()) plans.delete(id);
    if (plans.size >= 32) plans.delete(plans.keys().next().value!);
    const previewId = randomUUID();
    plans.set(previewId, { bundle: b, stamp: stamp(), until: Date.now() + 300000 });
    return {
      previewId,
      channels: b.channels.map((c) => c.id),
      groups: b.groups.map((g) => g.id),
      profiles: b.profiles.map((p) => p.name),
      needsCredentials: b.channels.map((c) => c.id),
      conflicts: conflicts(b),
    };
  }
  function apply(id: string) {
    const plan = plans.get(id);
    if (!plan || plan.until <= Date.now()) return fail('BUNDLE_PREVIEW_EXPIRED', 409);
    const b = plan.bundle;
    const prepared = b.channels.map((c) => customChannelRow(c, c.enabled));
    db.exec('BEGIN IMMEDIATE');
    try {
      if (stamp() !== plan.stamp) fail('BUNDLE_PREVIEW_CHANGED', 409);
      if (conflicts(b).length) fail('BUNDLE_CONFLICT', 409);
      for (const r of prepared)
        db.prepare('INSERT INTO switch_channels VALUES(?,?)').run(r.config.id, JSON.stringify(r));
      for (const g of b.groups)
        db.prepare('INSERT INTO switch_groups VALUES(?,?)').run(g.id, JSON.stringify(g));
      for (const p of b.profiles) cli.insertProfile(p);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    // On a crash after COMMIT, ordinary startup restores all groups, profiles and channels from these rows.
    for (const r of prepared) {
      gw.register(r.config);
      rows.set(r.config.id, r);
    }
    for (const g of b.groups) gw.groups.save(g);
    plans.delete(id);
    return { imported: true };
  }
  return (path: string, body: unknown) => {
    if (path === 'bundle/export' && z.strictObject({}).safeParse(body).success) return exportBundle();
    if (path === 'bundle/preview') {
      const v = z.strictObject({ bundle: configBundleInput }).safeParse(body);
      if (v.success) return preview(v.data.bundle);
    }
    if (path === 'bundle/apply') {
      const v = z.strictObject({ previewId: z.uuid() }).safeParse(body);
      if (v.success) return apply(v.data.previewId);
    }
    return fail('INVALID_CONFIG_BUNDLE');
  };
}
