import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  shell,
  type WebContents,
  type IpcMainInvokeEvent,
} from 'electron';
import { z } from 'zod';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  workspaceInputs,
  previewProviderImport,
  gatewayTemplate,
  switchboardGroupInput,
  memoryCommandInput,
  usageQueryInput,
  workspaceKey,
  nativeSpecInput,
  nativeActionInput,
  teamSpecInput,
  teamActionInput,
} from '@hlhaya-porta/core';
import type { startHost } from './host.js';
import { PlazaSession, plazaCommand } from './plaza.js';
import { PersonalSession, personalCommand } from './personal.js';
import { DesktopUpdater, desktopUpdateCommand } from './updater.js';
import { Subscriptions } from './subscriptions.js';
import { installChannelBridge } from './channel-bridge.js';
import { installCheckBridge } from './check-bridge.js';
import { installMcpBridge } from './mcp-bridge.js';
import { installKnowledgeBridge } from './knowledge-bridge.js';
import { installPipelineBridge } from './pipeline-bridge.js';
import { installHiveBridge } from './hive-bridge.js';
import { installRemoteBridge, type SupershellControls } from './remote-bridge.js';
import { installSessionBridge } from './session-bridge.js';
import { installStudioBridge } from './studio-bridge.js';
import { buildSupportBundlePayload, writeJsonAtomicStrict } from './support-bundle.js';

export function installBridge(
  contents: WebContents,
  page: string,
  host: Awaited<ReturnType<typeof startHost>>,
  extraSenders?: Map<WebContents, string>,
  controls?: SupershellControls,
) {
  const installed: string[] = [];
  const subs = new Subscriptions(contents, host.stream);
  let activeSender: WebContents = contents;
  function bind<T extends unknown[]>(
    name: string,
    args: z.ZodType<T>,
    action: (...values: NoInfer<T>) => unknown,
  ) {
    const topic = 'porta:' + name;
    ipcMain.handle(topic, (e: IpcMainInvokeEvent, ...raw: unknown[]) => {
      const expectedUrl = e.sender === contents ? page : extraSenders?.get(e.sender);
      if (
        !expectedUrl ||
        !e.senderFrame ||
        e.senderFrame !== e.sender.mainFrame ||
        e.senderFrame.url !== expectedUrl
      )
        throw new Error('Untrusted renderer');
      const result = args.safeParse(raw);
      if (!result.success) throw new Error('INVALID_REQUEST');
      activeSender = e.sender;
      return action(...result.data);
    });
    installed.push(topic);
  }
  const readDesktopVersion = (): string => {
    if (app.isPackaged) return app.getVersion();
    try {
      return readFileSync(new URL('../../../VERSION', import.meta.url), 'utf8').trim() || app.getVersion();
    } catch {
      return app.getVersion();
    }
  };
  const account = new PersonalSession();
  const plaza = new PlazaSession(
    url => shell.openExternal(url),
    undefined,
    undefined,
    undefined,
    ev => {
      if (!contents.isDestroyed()) contents.send('porta:plaza-delta', ev);
    },
  );
  let downloadsDir: string;
  try {
    downloadsDir = app.getPath('downloads');
  } catch {
    downloadsDir = path.join(app.getPath('userData'), 'downloads');
  }
  const updater = new DesktopUpdater({
    currentVersion: readDesktopVersion(),
    downloadsDir,
    openExternal: url => shell.openExternal(url),
  });
  bind('plaza', z.tuple([plazaCommand]), command => {
    if (activeSender !== contents) throw new Error('Untrusted renderer');
    if (command.action === 'login') account.close();
    return plaza.run(command);
  });
  bind('personal', z.tuple([personalCommand]), command => {
    if (activeSender !== contents) throw new Error('Untrusted renderer');
    if (command.action === 'authorize') plaza.close();
    return account.run(command);
  });
  bind('desktopUpdate', z.tuple([desktopUpdateCommand]), command => {
    if (activeSender !== contents) throw new Error('Untrusted renderer');
    return updater.run(command);
  });
  const id = z.uuid(),
    label = z.string().trim().min(1).max(300);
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
  const closeCheckSubs = installCheckBridge(bind, host, () => activeSender);
  installMcpBridge(bind, () => host.api('/api/workspaces'));
  installKnowledgeBridge(bind, host);
  installPipelineBridge(bind, host);
  installHiveBridge(bind, host);
  installRemoteBridge(bind, host, controls ?? { openQuickAsk() {}, expandQuickAskSession() {} });
  installSessionBridge(bind, host);
  const closeArenaSubs = installStudioBridge(bind, host, () => activeSender);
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
  bind('status', z.tuple([]), async () => ({
    health: await host.api('/health'),
    refs: host.refs,
    trustedRoots: host.trustedRoots,
  }));
  let exporting = false;
  const pickJsonSaveTarget = async (title: string, prefix: string) => {
    const window = BrowserWindow.fromWebContents(contents);
    if (!window) return { busy: true as const };
    const result = await dialog.showSaveDialog(window, {
      title,
      defaultPath: path.join(app.getPath('documents'), prefix + new Date().toISOString().replace(/[:.]/g, '-') + '.json'),
      filters: [{ name: 'JSON 诊断包', extensions: ['json'] }],
      properties: ['dontAddToRecent', 'showOverwriteConfirmation'],
    });
    if (result.canceled || !result.filePath) return { canceled: true as const };
    const file = result.filePath;
    if (!path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.json') {
      throw Error('DIAGNOSTIC_JSON_REQUIRED');
    }
    return { canceled: false as const, file };
  };
  bind('exportDiagnostics', z.tuple([id, z.int().min(1).max(100).optional()]), async (s, limit = 20) => {
    if (exporting) throw Error('DIAGNOSTIC_DIALOG_BUSY');
    exporting = true;
    try {
      const target = await pickJsonSaveTarget('保存脱敏诊断包', 'porta-diagnostics-');
      if ('busy' in target) throw Error('DIAGNOSTIC_DIALOG_BUSY');
      if (target.canceled) return { saved: false };
      const data = await host.api(
        '/api/diagnostics?' + new URLSearchParams({ sessionId: s, limit: String(limit) }),
      );
      await writeJsonAtomicStrict(target.file, data);
      return { saved: true, filename: path.basename(target.file) };
    } catch (e) {
      if (
        e instanceof Error &&
        ['DIAGNOSTIC_DIALOG_BUSY', 'DIAGNOSTIC_JSON_REQUIRED', 'DIAGNOSTIC_SIZE_LIMIT', 'WORKSPACE_NOT_AUTHORIZED'].includes(
          e.message,
        )
      )
        throw e;
      throw Error('DIAGNOSTIC_EXPORT_FAILED');
    } finally {
      exporting = false;
    }
  });
  bind(
    'exportSupportBundle',
    z.tuple([
      z.union([id, z.literal('')]).optional(),
      z
        .object({
          limit: z.int().min(1).max(100).optional(),
          maxLogBytes: z.int().min(4096).max(524288).optional(),
        })
        .optional(),
    ]),
    async (s?: string, opts?: { limit?: number; maxLogBytes?: number }) => {
      if (exporting) throw Error('SUPPORT_BUNDLE_BUSY');
      exporting = true;
      try {
        const target = await pickJsonSaveTarget('导出完整支持包', 'porta-support-bundle-');
        if ('busy' in target) throw Error('SUPPORT_BUNDLE_BUSY');
        if (target.canceled) return { saved: false };
        let diagnostics: unknown = null;
        let diagnosticsError: string | undefined;
        if (s) {
          try {
            diagnostics = await host.api(
              '/api/diagnostics?' + new URLSearchParams({ sessionId: s, limit: String(opts?.limit ?? 20) }),
            );
          } catch (err) {
            diagnosticsError = err instanceof Error ? err.message : String(err);
          }
        } else {
          diagnosticsError = 'NO_ACTIVE_SESSION';
        }
        const health = await host.api('/health').catch(() => null);
        const payload = await buildSupportBundlePayload({
          appVersion: app.getVersion(),
          platform: `${process.platform}-${process.arch}`,
          nodeVersion: process.version,
          electronVersion: process.versions.electron,
          logPath: host.logFilePath,
          maxLogBytes: opts?.maxLogBytes,
          diagnostics,
          diagnosticsError,
          health,
          trustedRootCount: host.trustedRoots.length,
          restartHistory: host.restartStats(),
        });
        await writeJsonAtomicStrict(target.file, payload);
        return { saved: true, filename: path.basename(target.file), logLines: payload.hostLog.lineCount };
      } catch (e) {
        if (
          e instanceof Error &&
          ['SUPPORT_BUNDLE_BUSY', 'DIAGNOSTIC_JSON_REQUIRED', 'DIAGNOSTIC_SIZE_LIMIT'].includes(e.message)
        )
          throw e;
        throw Error('SUPPORT_BUNDLE_EXPORT_FAILED');
      } finally {
        exporting = false;
      }
    },
  );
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
  bind('listWorkspaces', z.tuple([]), () => host.api('/api/workspaces'));
  for (const [name, schema] of Object.entries(workspaceInputs)) {
    bind(name, z.tuple([workspaceKey, schema]), (workspace, payload) =>
      host.api('/api/workspaces/' + workspace + '/' + name, payload),
    );
  }
  bind('subscribe', z.tuple([id, id]), (key, runId) => subs.start(key, runId, activeSender));
  bind('ack', z.tuple([id, z.int().nonnegative()]), (key, seq) => subs.ack(key, seq));
  bind('unsubscribe', z.tuple([id]), (key) => subs.stop(key));
  contents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      account.close(); plaza.close();
      subs.clear();
      closeCheckSubs();
      closeArenaSubs();
      clearImport();
    }
  });
  contents.on('render-process-gone', () => {
    account.close(); plaza.close();
    subs.clear();
    closeCheckSubs();
    closeArenaSubs();
    clearImport();
  });
  const close = () => {
    clearImport();
    account.close(); plaza.close();
    subs.clear();
    closeCheckSubs();
    closeArenaSubs();
    for (const topic of installed.splice(0)) ipcMain.removeHandler(topic);
  };
  contents.once('destroyed', close);
  return close;
}
