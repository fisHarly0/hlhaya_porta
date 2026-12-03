import { BrowserWindow, dialog, type WebContents } from 'electron';
import path from 'node:path';
import { z } from 'zod';
import { budgetMutationInput, configBundleInput } from '@hlhaya-porta/core';
import type { startHost } from './host.js';

type Bind = <T extends unknown[]>(
  name: string,
  args: z.ZodType<T>,
  action: (...values: NoInfer<T>) => unknown,
) => void;
const channel = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
const model = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_./:@+~-]{0,199}$/);
const engineModel = z.string().trim().min(1).max(160).refine((s) => !/[\u0000-\u001f\u007f]/.test(s));
const custom = z.strictObject({
  id: channel,
  name: z.string().trim().min(1).max(128),
  protocol: z.enum(['openai-chat', 'openai-responses', 'anthropic-messages', 'gemini-native']),
  baseUrl: z.string().url().max(2048),
  models: z.array(model).min(1).max(256),
  modelMapping: z
    .record(model, model)
    .refine((m) => Object.keys(m).length <= 256)
    .optional(),
  mode: z.enum(['create', 'edit']),
});

export function installChannelBridge(
  bind: Bind,
  contents: WebContents,
  host: Awaited<ReturnType<typeof startHost>>,
) {
  const base = '/api/switchboard/channels';
  const board = (path: string, body: object = {}) => host.api('/api/switchboard/' + path, body);
  bind('switchBudget', z.tuple([]), () => board('budget/view'));
  bind('switchBudgetChange', z.tuple([budgetMutationInput]), (mutation) => board('budget/change', mutation));
  bind('switchBundleExport', z.tuple([]), () => board('bundle/export'));
  bind('switchBundlePreview', z.tuple([configBundleInput]), (bundle) => board('bundle/preview', { bundle }));
  bind('switchBundleApply', z.tuple([z.uuid()]), (previewId) => board('bundle/apply', { previewId }));
  const engine = '/api/engine/settings';
  bind('engineSettings', z.tuple([]), () => host.api(engine));
  bind('engineRescan', z.tuple([]), () => host.api('/api/engine/rescan', {}));
  let picking = false;
  bind('engineSave', z.tuple([engineModel, z.boolean()]), async (model, pick) => {
    if (!pick) return host.api(engine, { model });
    const win = BrowserWindow.fromWebContents(contents);
    if (!win || picking) throw Error('PICKER_BUSY');
    picking = true;
    try {
      const choice = await dialog.showOpenDialog(win, {
        title: '选择 Codex 可执行文件',
        defaultPath: path.join(
          process.env.LOCALAPPDATA ?? process.env.USERPROFILE ?? path.parse(process.execPath).root,
          'codex.exe',
        ),
        filters: [{ name: 'Codex', extensions: ['exe'] }],
        properties: ['openFile', 'dontAddToRecent'],
      });
      if (choice.canceled) return null;
      const [executable] = choice.filePaths;
      if (
        choice.filePaths.length !== 1 ||
        !executable ||
        !path.isAbsolute(executable) ||
        path.basename(executable).toLowerCase() !== 'codex.exe'
      )
        throw Error('INVALID_ENGINE_EXECUTABLE');
      return await host.setPickedEngine(model, executable);
    } finally {
      picking = false;
    }
  });
  bind(
    'customChannelSave',
    z.tuple([custom, z.string().min(1).max(4096).optional()]),
    async (input, key?: string) => {
      const uri = input.mode === 'create' ? base : base + '/' + input.id + '/edit';
      const reply = z
        .object({ channelId: channel, credentialRevision: z.uuid(), credentialRef: z.string().optional() })
        .parse(await host.api(uri, input));
      if (reply.channelId !== input.id) throw Error('CHANNEL_RECEIPT_MISMATCH');
      if (key) {
        if (reply.credentialRef !== 'switchboard/' + input.id) throw Error('SWITCHBOARD_CREDENTIAL_NOT_SAVED');
        try {
          await host.saveSwitchCredential(input.id, key, reply.credentialRevision, input.baseUrl);
        } catch {
          throw Error('SWITCHBOARD_CREDENTIAL_NOT_SAVED');
        }
      }
      return { channelId: input.id };
    },
  );
  bind('customChannelEnabled', z.tuple([channel, z.boolean()]), (id, enabled) =>
    host.api(base + '/' + id + '/enabled', { enabled }),
  );
  const registeredId = z.string().regex(/^[a-zA-Z0-9_-][\w.-]{0,99}$/);
  bind(
    'customChannelDelete',
    z.tuple([channel, z.array(registeredId).max(512).optional()]),
    (id, detachGroups?: string[]) =>
      host.api(base + '/' + id + '/delete', detachGroups ? { detachGroups } : {}),
  );
  bind('customChannelProbe', z.tuple([registeredId]), (id) => host.api(base + '/' + id + '/probe', {}));
}
