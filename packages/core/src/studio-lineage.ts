import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
import type { StudioDrivers, StudioInputRef } from '@hlhaya-porta/media-channels';
import type { StudioRequest, StudioSource, StudioPreview, StudioDocument } from '@hlhaya-porta/contracts';
import { workspaceId } from './file-ledger.js';
import { mediaAssert, sha256, StudioCas } from './studio-cas.js';
import { StudioStore } from './studio-store.js';
export function fingerprint(input: unknown): string {
  // JSON 对象的属性顺序不会改变一次操作的身份。
  const serialize = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.map(serialize)
      : x && typeof x === 'object'
        ? Object.fromEntries(
            Object.entries(x)
              .filter(([, v]) => v !== undefined)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([k, v]) => [k, serialize(v)]),
          )
        : x;
  return sha256(JSON.stringify(serialize(input)));
}
async function source(bus: CapabilityBus, doc: StudioDocument): Promise<StudioSource> {
  const data = await bus.workspace.readText(doc.relativePath);
  const excerpt =
    doc.startLine && doc.endLine
      ? await bus.workspace.selection(doc.relativePath, doc.startLine, doc.endLine, data.sha256)
      : data.text;
  return { ...doc, workspaceId: workspaceId(bus), sha256: data.sha256, excerpt };
}
export async function prepareStudio(
  store: StudioStore,
  cas: StudioCas,
  drivers: StudioDrivers,
  bus: CapabilityBus,
  request: StudioRequest,
) {
  const key = workspaceId(bus),
    refs: StudioInputRef[] = [];
  const parent = request.fromAssetId ? store.asset(request.fromAssetId, key) : undefined;
  const inputAssets = request.references.map((ref) => store.asset(ref.assetId, key));
  for (const [i, row] of request.references.entries()) {
    const asset = inputAssets[i]!;
    mediaAssert(row.expectedSha256 === asset.sha256, 'ASSET_HASH_MISMATCH');
    const bytes = await cas.read(asset.sha256);
    refs.push({ ...row, mimeType: asset.mimeType, bytes });
  }
  const inherited = parent?.source ?? inputAssets.find((a) => a.source)?.source;
  const doc =
    request.document ??
    (inherited
      ? { relativePath: inherited.relativePath, startLine: inherited.startLine, endLine: inherited.endLine }
      : undefined);
  const bound = doc ? await source(bus, doc) : undefined;
  const prepared = drivers.prepare(
    {
      idempotencyKey: request.requestId,
      kind: request.kind,
      channelId: request.channelId,
      model: request.model,
      prompt: request.prompt + (bound ? '\n\n' + bound.excerpt : ''),
      negativePrompt: request.negativePrompt,
      seed: request.seed,
      batchCount: request.batchCount,
      workflowTemplateId: request.workflowTemplateId,
      params: request.params,
      references: request.references.map(({ assetId, role }) => ({ assetId, role })),
    },
    refs,
  );
  const changes: StudioPreview['changes'] = [];
  const compare = (kind: StudioPreview['changes'][number]['kind'], old: unknown, next: unknown) => {
    if (fingerprint(old ?? null) !== fingerprint(next ?? null))
      changes.push({
        kind,
        oldValue: typeof old === 'string' ? old : JSON.stringify(old ?? null),
        newValue: typeof next === 'string' ? next : JSON.stringify(next ?? null),
      });
  };
  for (const ref of [parent, ...inputAssets]) {
    if (!ref?.source) continue;
    const prior = ref.source,
      current = bound?.relativePath === prior.relativePath ? bound : await source(bus, prior);
    compare('doc_changed', prior.sha256, current.sha256);
  }
  if (parent) {
    const old = parent.sourceJobId ? store.job(parent.sourceJobId, key).request : undefined;
    if (old) {
      compare('model_changed', [old.channelId, old.model], [request.channelId, request.model]);
      compare('seed_changed', old.seed, request.seed);
      compare(
        'doc_changed',
        old.document ?? parent.source?.relativePath ?? null,
        request.document ?? inherited?.relativePath ?? null,
      );
      compare(
        'params_changed',
        [
          old.params ?? {},
          old.prompt,
          old.negativePrompt,
          old.batchCount ?? 1,
          old.workflowTemplateId,
          parent.workflowSha256,
        ],
        [
          request.params ?? {},
          request.prompt,
          request.negativePrompt,
          request.batchCount ?? 1,
          request.workflowTemplateId,
          prepared.workflowSha256,
        ],
      );
      compare('ref_asset_changed', parent.parentRefs, request.references);
    }
  }
  const confirmation = fingerprint({
    workspace: key,
    request,
    route: prepared.routeSha256,
    sourceSha: bound?.sha256,
    prepared: prepared.recipe,
    workflow: prepared.workflowSha256,
    changes,
  });
  return { prepared, preview: { source: bound, changes, confirmation } satisfies StudioPreview };
}
