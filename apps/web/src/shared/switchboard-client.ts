import {
  gatewayTemplate,
  type BudgetMutation,
  type ConfigBundle,
  type PortaDesktopBridge as Bridge,
} from '@hlhaya-porta/contracts';
import { requestEnvelope, requireBridge, type DaemonConnectionConfig } from './daemon-client';
export type BoardState = Awaited<ReturnType<Bridge['switchboardState']>>;
export type CustomChannel = Parameters<Bridge['customChannelSave']>[0];
export type AddChannel = Parameters<Bridge['switchboardAdd']>[0];
export type BoardGroup = Parameters<Bridge['switchboardSaveGroup']>[0];
export type CliChoice = Parameters<Bridge['switchboardPreviewCli']>[0];
export type ImportPreview = Awaited<ReturnType<Bridge['switchboardPreviewImport']>>;
export type ConfigPreview = Awaited<ReturnType<Bridge['switchboardPreviewCli']>>;
export function switchboardClient(conn: DaemonConnectionConfig) {
  const root = '/api/switchboard/';
  function route<T>(fn: (b: Bridge) => Promise<T>, url: string, body?: object): Promise<T> {
    if (conn.mode === 'desktop') return fn(requireBridge());
    if (conn.mode !== 'live') throw Error('请连接本机 Core');
    return requestEnvelope(
      conn,
      root + url,
      body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) },
    );
  }
  async function command(fn: (b: Bridge) => Promise<void>, url: string, body: object): Promise<void> {
    await route(fn, url, body);
  }
  return {
    state: () => route((b) => b.switchboardState(), 'state'),
    budget: () => route((b) => b.switchBudget(), 'budget/view', {}),
    changeBudget: (mutation: BudgetMutation) =>
      route((b) => b.switchBudgetChange(mutation), 'budget/change', mutation),
    exportBundle: () => route((b) => b.switchBundleExport(), 'bundle/export', {}),
    previewBundle: (bundle: ConfigBundle) =>
      route((b) => b.switchBundlePreview(bundle), 'bundle/preview', { bundle }),
    applyBundle: (previewId: string) =>
      route((b) => b.switchBundleApply(previewId), 'bundle/apply', { previewId }),
    saveCustom: (input: CustomChannel, key?: string) => {
      if (key && conn.mode !== 'desktop') throw Error('请在桌面端加密保存密钥。');
      const path =
        input.mode === 'create' ? 'channels' : 'channels/' + encodeURIComponent(input.id) + '/edit';
      const { id, name, protocol, baseUrl, models, modelMapping, mode } = input;
      const definition = {
        id,
        name,
        protocol,
        baseUrl,
        models,
        ...(modelMapping ? { modelMapping } : {}),
        mode,
      };
      return route((b) => b.customChannelSave(definition, key), path, definition);
    },
    enableCustom: (id: string, enabled: boolean) =>
      route((b) => b.customChannelEnabled(id, enabled), 'channels/' + encodeURIComponent(id) + '/enabled', {
        enabled,
      }),
    deleteCustom: (id: string, detachGroups?: string[]) =>
      route(
        (b) => b.customChannelDelete(id, detachGroups),
        'channels/' + encodeURIComponent(id) + '/delete',
        { detachGroups },
      ),
    probeCustom: (id: string) =>
      route((b) => b.customChannelProbe(id), 'channels/' + encodeURIComponent(id) + '/probe', {}),
    copyTemplate: (kind: 'curl' | 'env', origin: string) =>
      conn.mode === 'desktop'
        ? requireBridge().switchboardCopyTemplate(kind)
        : navigator.clipboard.writeText(gatewayTemplate(kind, origin)),
    previewImport: (raw: string) => {
      if (conn.mode !== 'desktop') throw Error('请在桌面端预览导入链接。');
      return requireBridge().switchboardPreviewImport(raw);
    },
    discard: (id: string) =>
      conn.mode === 'desktop' ? requireBridge().switchboardDiscardImport(id) : Promise.resolve(),
    add: (input: AddChannel, key?: string) => {
      if (key && conn.mode !== 'desktop') throw Error('请在桌面端加密保存密钥。');
      return route((b) => b.switchboardAdd(input, key), 'add', input);
    },
    confirm: (id: string) => {
      if (conn.mode !== 'desktop') throw Error('请在桌面端确认导入。');
      return requireBridge().switchboardConfirmImport(id);
    },
    discover: (channelId: string) =>
      route((b) => b.switchboardDiscover(channelId), 'discover', { channelId }),
    sync: () => route((b) => b.switchboardSyncModels(), 'sync-models', {}),
    probe: () => route((b) => b.switchboardProbeMagpie(), 'probe-magpie', {}),
    saveGroup: (group: BoardGroup) => command((b) => b.switchboardSaveGroup(group), 'save-group', { group }),
    unrest: (channelId: string, model?: string) =>
      command((b) => b.switchboardUnrest(channelId, model), 'unrest', { channelId, model }),
    rotate: () => command((b) => b.switchboardRotate(), 'rotate', {}),
    previewCli: (input: CliChoice) => route((b) => b.switchboardPreviewCli(input), 'preview-cli', input),
    apply: (previewId: string) =>
      command((b) => b.switchboardApplyCli(previewId), 'apply-cli', { previewId }),
    saveProfile: (name: string) => command((b) => b.switchboardSaveProfile(name), 'save-profile', { name }),
    previewProfile: (name: string) =>
      route((b) => b.switchboardPreviewProfile(name), 'preview-profile', { name }),
  };
}
export type BoardClient = ReturnType<typeof switchboardClient>;
