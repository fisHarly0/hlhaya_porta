import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  type WebContents,
  type IpcMainInvokeEvent,
} from 'electron';
import { z } from 'zod';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { open, rename, unlink } from 'node:fs/promises';
import {
  workspaceInputs,
  previewProviderImport,
  gatewayTemplate,
  switchboardGroupInput,
  memoryCommandInput,
  usageQueryInput,
  workspaceKey,
  selectionsInput,
  nativeSpecInput,
  nativeActionInput,
  teamSpecInput,
  teamActionInput,
  studioInput,
  studioActionInput,
  studioImportInput,
} from '@hlhaya-porta/core';
import type { startHost } from './host.js';
import { Subscriptions } from './subscriptions.js';
import { installChannelBridge } from './channel-bridge.js';
import { installMcpBridge } from './mcp-bridge.js';

export function installBridge(
  contents: WebContents,
  page: string,
  host: Awaited<ReturnType<typeof startHost>>,
) {
  const installed: string[] = [];
  const subs = new Subscriptions(contents, host.stream);
  function bind<T extends unknown[]>(
    name: string,
    args: z.ZodType<T>,
    action: (...values: NoInfer<T>) => unknown,
  ) {
    const topic = 'porta:' + name;
    ipcMain.handle(topic, (e: IpcMainInvokeEvent, ...raw: unknown[]) => {
      if (
        e.sender !== contents ||
        !e.senderFrame ||
        e.senderFrame !== contents.mainFrame ||
        e.senderFrame.url !== page
      )
        throw new Error('Untrusted renderer');
      const result = args.safeParse(raw);
      if (!result.success) throw new Error('INVALID_REQUEST');
      return action(...result.data);
    });
    installed.push(topic);
  }
  const id = z.uuid(),
    label = z.string().trim().min(1).max(300),
    text = z.string().min(1).max(256000);
  const session = (key: string) => '/api/sessions/' + key;
  const board = (method: string, body?: object) => host.api('/api/switchboard/' + method, body);
  const channel = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
    model = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_./:@+~-]{0,199}$/);
  const effort = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);
  const cliChange = z.strictObject({
    client: z.enum(['codex', 'claude', 'gemini', 'opencode', 'continue', 'aider']),
    mode: z.enum(['native', 'gateway']),
    model: model.optional(),
    effort: effort.optional(),
  });
  const provider = z.strictObject({
    presetId: channel,
    regionId: channel.optional(),
    channelId: channel,
    name: label.optional(),
    models: z.array(model).max(256).optional(),
  });

  installChannelBridge(bind, contents, host);
  installMcpBridge(bind, () => host.api('/api/workspaces'));
  const confirmReceipt = z.object({
    channelId: channel,
    credentialRef: label.optional(),
    credentialRevision: z.uuid().optional(),
  });
  let staged: { id: string; channelId: string; key?: string } | undefined,
    expiry: ReturnType<typeof setTimeout> | undefined,
    epoch = 0;
  function clearImport() {
    ++epoch;
    clearTimeout(expiry);
    staged = undefined;
  }
  async function saveNewKey(reply: unknown, key?: string) {
    const r = confirmReceipt.parse(reply);
    if (key) {
      if (r.credentialRef !== 'switchboard/' + r.channelId || !r.credentialRevision)
        throw Error('SWITCHBOARD_CREDENTIAL_NOT_SAVED');
      try {
        await host.saveSwitchCredential(r.channelId, key, r.credentialRevision);
      } catch {
        throw Error('SWITCHBOARD_CREDENTIAL_NOT_SAVED');
      }
    }
    return { channelId: r.channelId, credentialRef: r.credentialRef };
  }
  bind('switchboardState', z.tuple([]), () => board('state'));
  bind('switchboardCopyTemplate', z.tuple([z.enum(['curl', 'env'])]), async (kind) => {
    const { gateway } = z.object({ gateway: z.object({ origin: z.string() }) }).parse(await board('state'));
    clipboard.writeText(gatewayTemplate(kind, gateway.origin));
  });
  bind('switchboardPreviewImport', z.tuple([z.string().min(1).max(16384)]), async (raw) => {
    clearImport();
    const seq = epoch;
    const parsed = previewProviderImport(raw);
    const url = new URL(raw),
      fragment = new URLSearchParams(url.hash.slice(1).replace(/^\?/, ''));
    url.searchParams.delete('key');
    fragment.delete('key');
    url.hash = fragment.toString();
    const result = await board('preview-import', { link: url.href });
    const checked = z.object({ previewId: id, channel: z.object({ id: channel }) }).parse(result);
    if (checked.channel.id !== parsed.channel.id) throw Error('IMPORT_RECEIPT_MISMATCH');
    if (seq !== epoch || contents.isDestroyed()) throw Error('PREVIEW_EXPIRED');
    staged = { id: checked.previewId, channelId: checked.channel.id, key: parsed.secret };
    expiry = setTimeout(clearImport, 120000);
    expiry.unref();
    return { previewId: checked.previewId, channel: parsed.channel };
  });
  bind('switchboardDiscardImport', z.tuple([id]), (key) => {
    if (staged?.id === key) clearImport();
  });
  bind('switchboardConfirmImport', z.tuple([id]), async (previewId) => {
    const pending = staged;
    if (!pending || pending.id !== previewId) throw Error('PREVIEW_EXPIRED');
    clearImport();
    const receipt = confirmReceipt.parse(await board('confirm-import', { previewId }));
    if (receipt.channelId !== pending.channelId) throw Error('IMPORT_RECEIPT_MISMATCH');
    return saveNewKey(receipt, pending.key);
  });
  bind(
    'switchboardAdd',
    z.tuple([provider, z.string().min(1).max(4096).optional()]),
    async (p, key?: string) => {
      const receipt = confirmReceipt.parse(await board('add', p));
      if (receipt.channelId !== p.channelId) throw Error('IMPORT_RECEIPT_MISMATCH');
      return saveNewKey(receipt, key);
    },
  );
  bind('switchboardDiscover', z.tuple([channel]), (channelId) => board('discover', { channelId }));
  bind('switchboardSyncModels', z.tuple([]), () => board('sync-models', {}));
  bind('switchboardProbeMagpie', z.tuple([]), () => board('probe-magpie', {}));
  bind('switchboardSaveGroup', z.tuple([switchboardGroupInput]), async (group) => {
    await board('save-group', { group });
  });
  bind(
    'switchboardUnrest',
    z.tuple([switchboardGroupInput.shape.id, model.optional()]),
    async (channelId, model?: string) => {
      await board('unrest', { channelId, model });
    },
  );
  bind('switchboardRotate', z.tuple([]), async () => {
    await board('rotate', {});
  });
  bind(
    'switchboardPreviewCli',
    z.tuple([z.strictObject({ changes: z.array(cliChange).min(1).max(6) })]),
    (p) => board('preview-cli', p),
  );
  bind('switchboardApplyCli', z.tuple([id]), async (previewId) => {
    await board('apply-cli', { previewId });
  });
  bind('switchboardSaveProfile', z.tuple([label]), async (name) => {
    await board('save-profile', { name });
  });
  bind('switchboardPreviewProfile', z.tuple([label]), (name) => board('preview-profile', { name }));
  bind('engineStatus', z.tuple([id]), (s) => host.api(session(s) + '/engines'));
  const schedules = '/api/schedules';
  bind('schedules', z.tuple([id]), (s) => host.api(schedules + '?sessionId=' + s));
  bind(
    'createSchedule',
    z.tuple([
      z.strictObject({
        sessionId: id,
        requestId: id.optional(),
        kind: z.enum(['git', 'aoci', 'health', 'quota', 'daily', 'proposal']),
        intervalMinutes: z.int().min(15).max(525600),
        title: z.string().trim().min(1).max(240),
      }),
    ]),
    (p) => host.api(schedules, p),
  );
  bind(
    'scheduleAction',
    z.tuple([id, id, z.enum(['pause', 'resume', 'run']), id.optional()]),
    (s, k, action, requestId?: string) =>
      host.api(schedules + '/' + k + '/actions', { sessionId: s, action, requestId }),
  );
  bind('scheduleProposal', z.tuple([id, id, z.enum(['acknowledge', 'dismiss'])]), (s, k, decision) =>
    host.api(schedules + '/proposals/' + k, { sessionId: s, decision }),
  );
  const nativeTasks = '/api/collaboration/tasks';
  const teams = '/api/collaboration/teams';
  const media = '/api/media/';
  const insights = '/api/insights/';
  const ext = (s: string) => '/api/sessions/' + s + '/extensions';
  const registration = z
    .string()
    .min(1)
    .max(160)
    .refine((v) => v !== '.' && v !== '..' && !/[\\/\x00-\x1f]/.test(v));
  const search = z.string().max(256);
  bind(
    'workspaceMemory',
    z.tuple([id, z.string().max(512).optional(), z.boolean().optional()]),
    (sessionId, query?: string, includeGlobalUser?: boolean) => {
      const params = new URLSearchParams({ sessionId });
      if (query) params.set('query', query);
      if (includeGlobalUser !== undefined) params.set('includeGlobalUser', String(includeGlobalUser));
      return host.api(insights + 'memory?' + params);
    },
  );
  bind('changeMemory', z.tuple([id, memoryCommandInput]), (sessionId, command) =>
    host.api(insights + 'memory', { sessionId, command }),
  );
  bind('routingStatus', z.tuple([]), () => host.api(insights + 'routing'));
  bind('switchRouting', z.tuple([z.enum(['aggregation', 'failover'])]), (mode) =>
    host.api(insights + 'routing', { mode }),
  );
  bind('relayUsage', z.tuple([usageQueryInput.optional()]), (options = {}) => {
    const q = new URLSearchParams();
    for (const [key, value] of Object.entries(options ?? {}))
      if (value !== undefined) q.set(key, String(value));
    return host.api(insights + 'usage?' + q);
  });
  bind('channelBalance', z.tuple([label]), (channelId) => host.api(insights + 'balance', { channelId }));
  bind('extensionsState', z.tuple([id]), (s) => host.api(ext(s)));
  bind('workspaceAoci', z.tuple([id]), (s) => host.api(ext(s) + '/aoci'));
  bind('setExtensionSafeMode', z.tuple([id, z.boolean()]), (s, enabled) =>
    host.api(ext(s) + '/safe-mode', { enabled }),
  );
  bind('setMcpServer', z.tuple([id, registration, z.boolean()]), (s, k, enabled) =>
    host.api(ext(s) + '/servers/' + encodeURIComponent(k), { enabled }),
  );
  bind('setWorkspaceSkill', z.tuple([id, registration, z.boolean()]), (s, k, enabled) =>
    host.api(ext(s) + '/skills/' + encodeURIComponent(k), { enabled }),
  );
  bind('searchExtensionTools', z.tuple([id, search]), (s, query) => host.api(ext(s) + '/search', { query }));
  const mediaQuery = z.strictObject({ sessionId: id, kind: z.enum(['image', 'video']).optional() });
  bind('studioCatalog', z.tuple([]), () => host.api(media + 'catalog'));
  bind('studioPreview', z.tuple([studioInput]), (payload) => host.api(media + 'preview', payload));
  bind(
    'studioSubmit',
    z.tuple([
      studioInput,
      z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    ]),
    (request, confirmation?: string) => host.api(media + 'jobs', { request, confirmation }),
  );
  bind('studioImport', z.tuple([studioImportInput]), (payload) => host.api(media + 'import', payload));
  for (const [rpc, name] of [
    ['studioAssets', 'assets'],
    ['studioJobs', 'jobs'],
  ] as const) {
    bind(rpc, z.tuple([mediaQuery]), ({ sessionId, kind }) => {
      const q = new URLSearchParams({ sessionId });
      if (kind) q.set('kind', kind);
      return host.api(media + name + '?' + q);
    });
  }
  bind('studioJob', z.tuple([id, id]), (s, k) => host.api(media + 'jobs/' + k + '?sessionId=' + s));
  bind('studioAsset', z.tuple([id, id]), (s, k) => host.api(media + 'assets/' + k + '?sessionId=' + s));
  bind('studioBytes', z.tuple([id, id]), (s, k) => host.mediaBytes(s, k));
  bind('studioJobAction', z.tuple([id, id, studioActionInput]), (sessionId, k, action) =>
    host.api(media + 'jobs/' + k + '/actions', { sessionId, action }),
  );
  const filters = z.strictObject({
    query: z.string().max(256).optional(),
    status: z.enum(['active', 'review', 'uncertain', 'completed', 'revoked']).optional(),
    workspaceId: workspaceKey.optional(),
  });
  bind('collaborationOverview', z.tuple([filters.optional()]), (query = {}) =>
    host.api('/api/collaboration/overview?' + new URLSearchParams(query).toString()),
  );
  bind('teamCreate', z.tuple([teamSpecInput]), (spec) => host.api(teams, spec));
  bind('teamDetail', z.tuple([id]), (key) => host.api(teams + '/' + key));
  bind('teamAction', z.tuple([id, teamActionInput]), (key, action) =>
    host.api(teams + '/' + key + '/actions', action),
  );
  bind(
    'teamDelivery',
    z.tuple([
      id,
      id,
      z
        .string()
        .regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
        .optional(),
    ]),
    (key, run, sha?: string) => host.api(teams + '/' + key + '/delivery/' + run + (sha ? '?sha=' + sha : '')),
  );
  bind('collaborationCatalog', z.tuple([id]), (s) => host.api('/api/collaboration/catalog?sessionId=' + s));
  bind('collaborationList', z.tuple([id]), (s) => host.api(nativeTasks + '?sessionId=' + s));
  bind('collaborationCreate', z.tuple([nativeSpecInput]), (spec) => host.api(nativeTasks, spec));
  bind('collaborationTask', z.tuple([id]), (key) => host.api(nativeTasks + '/' + key));
  bind('collaborationAction', z.tuple([id, nativeActionInput]), (key, body) =>
    host.api(nativeTasks + '/' + key + '/actions', body),
  );
  const run = (key: string) => '/api/runs/' + key;
  bind('status', z.tuple([]), async () => ({
    health: await host.api('/health'),
    refs: host.refs,
    trustedRoots: host.trustedRoots,
  }));
  let exporting = false;
  bind('exportDiagnostics', z.tuple([id, z.int().min(1).max(100).optional()]), async (s, limit = 20) => {
    const window = BrowserWindow.fromWebContents(contents);
    if (!window || exporting) throw Error('DIAGNOSTIC_DIALOG_BUSY');
    exporting = true;
    try {
      const result = await dialog.showSaveDialog(window, {
        title: '保存脱敏诊断包',
        defaultPath: path.join(app.getPath('documents'), 'porta-diagnostics-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'),
        filters: [{ name: 'JSON 诊断包', extensions: ['json'] }],
        properties: ['dontAddToRecent', 'showOverwriteConfirmation'],
      });
      if (result.canceled || !result.filePath) return { saved: false };
      const file = result.filePath;
      if (!path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.json')
        throw Error('DIAGNOSTIC_JSON_REQUIRED');
      const data = await host.api(
        '/api/diagnostics?' + new URLSearchParams({ sessionId: s, limit: String(limit) }),
      );
      const payload = JSON.stringify(data, null, 2);
      if (!payload || Buffer.byteLength(payload) > 2 * 1024 * 1024) throw Error('DIAGNOSTIC_SIZE_LIMIT');
      const temp = path.join(path.dirname(file), '.porta-diagnostics-' + randomUUID() + '.tmp');
      const handle = await open(temp, 'wx', 0o600);
      try {
        try {
          await handle.writeFile(payload + '\n', 'utf8');
          await handle.sync();
        } finally {
          await handle.close();
        }
        await rename(temp, file);
      } catch (e) {
        await unlink(temp).catch((cleanupError) => { if (cleanupError.code !== 'ENOENT') throw cleanupError; });
        throw e;
      }
      return { saved: true, filename: path.basename(file) };
    } catch (e) {
      if (
        e instanceof Error &&
        ['DIAGNOSTIC_JSON_REQUIRED', 'DIAGNOSTIC_SIZE_LIMIT', 'WORKSPACE_NOT_AUTHORIZED'].includes(e.message)
      )
        throw e;
      throw Error('DIAGNOSTIC_EXPORT_FAILED');
    } finally {
      exporting = false;
    }
  });
  let picking = false;
  bind('pickWorkspace', z.tuple([]), async () => {
    const window = BrowserWindow.fromWebContents(contents);
    if (!window || picking) throw new Error('PICKER_BUSY');
    picking = true;
    try {
      const result = await dialog.showOpenDialog(window, {
        title: '选择并授权工作区',
        properties: ['openDirectory', 'dontAddToRecent'],
      });
      if (result.canceled || !result.filePaths.length) return null;
      return await host.registerWorkspace(result.filePaths[0]);
    } finally {
      picking = false;
    }
  });
  bind('save', z.tuple([z.string().min(1).max(256), z.string().min(1).max(16384)]), async (ref, key) => {
    if (host.refs.includes(ref) || !ref.startsWith('switchboard/')) return host.save(ref, key);
    await host.saveSwitchCredential(ref.slice('switchboard/'.length), key);
  });
  const createOptions = z.strictObject({
    model: label.optional(),
    workspacePath: z.string().min(1).max(4096).optional(),
  });
  bind('create', z.tuple([label, createOptions.optional()]), (title, opts = {}) => {
    if (opts?.workspacePath && !host.trustedRoots.includes(opts.workspacePath))
      throw new Error('WORKSPACE_NOT_AUTHORIZED');
    return host.api('/api/sessions', { title, ...opts });
  });
  bind(
    'turn',
    z.tuple([
      id,
      text,
      id,
      z
        .strictObject({
          model: label.optional(),
          preferredChannelId: label.optional(),
          enableReasoning: z.boolean().optional(),
          selections: selectionsInput.optional(),
          engine: z.enum(['porta-native', 'codex-app-server']).optional(),
          billingFingerprint: z.string().min(1).max(256).optional(),
        })
        .optional(),
    ]),
    (s, text, clientTurnId, opts = {}) => host.api(session(s) + '/turns', { text, clientTurnId, ...opts }),
  );
  bind('run', z.tuple([id]), (r) => host.api(run(r)));
  bind('cancel', z.tuple([id]), (r) => host.api(run(r) + '/cancel', {}));
  bind('listWorkspaces', z.tuple([]), () => host.api('/api/workspaces'));
  for (const [name, schema] of Object.entries(workspaceInputs)) {
    bind(name, z.tuple([workspaceKey, schema]), (workspace, payload) =>
      host.api('/api/workspaces/' + workspace + '/' + name, payload),
    );
  }
  bind('sessions', z.tuple([]), () => host.api('/api/sessions'));
  bind('sessionTree', z.tuple([]), () => host.api('/api/sessions/tree'));
  bind('sessionDetail', z.tuple([id]), (s) => host.api(session(s)));
  bind('forkSession', z.tuple([id, z.strictObject({ fromMessageId: id, title: label.optional() })]), (s, p) =>
    host.api(session(s) + '/fork', p),
  );
  bind('listQueue', z.tuple([id]), (s) => host.api(session(s) + '/queue'));
  bind(
    'enqueue',
    z.tuple([
      id,
      z.strictObject({
        clientTurnId: id,
        text,
        sendNow: z.boolean().optional(),
        expectedRunId: id.optional(),
      }),
    ]),
    (s, p) => host.api(session(s) + '/queue', p),
  );
  bind(
    'queueAction',
    z.tuple([id, id, z.enum(['resume', 'send-now', 'remove']), id.optional()]),
    (s, q, a, expectedRunId?: string) => host.api(session(s) + '/queue/' + q + '/' + a, { expectedRunId }),
  );
  bind('getApproval', z.tuple([id]), (a) => host.api('/api/approvals/' + a));
  bind('decideApproval', z.tuple([id, z.boolean()]), (a, approve) =>
    host.api('/api/approvals/' + a + '/decision', { approve }),
  );
  bind(
    'gitHistory',
    z.tuple([
      id,
      z
        .strictObject({ limit: z.int().min(1).max(100).optional(), cursor: z.string().max(128).optional() })
        .optional(),
    ]),
    (s, opts = {}) => {
      const q = new URLSearchParams({ limit: String(opts?.limit ?? 50) });
      if (opts?.cursor) q.set('cursor', opts.cursor);
      return host.api(session(s) + '/git/history?' + q);
    },
  );
  bind('gitCommit', z.tuple([id, z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i)]), (s, sha) =>
    host.api(session(s) + '/git/commits/' + sha),
  );
  bind('subscribe', z.tuple([id, id]), (key, runId) => subs.start(key, runId));
  bind('ack', z.tuple([id, z.int().nonnegative()]), (key, seq) => subs.ack(key, seq));
  bind('unsubscribe', z.tuple([id]), (key) => subs.stop(key));
  contents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      subs.clear();
      clearImport();
    }
  });
  contents.on('render-process-gone', () => {
    subs.clear();
    clearImport();
  });
  const close = () => {
    clearImport();
    subs.clear();
    for (const topic of installed.splice(0)) ipcMain.removeHandler(topic);
  };
  contents.once('destroyed', close);
  return close;
}
