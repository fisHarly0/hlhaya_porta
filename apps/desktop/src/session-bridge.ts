import { z } from 'zod';
import {
  chatDocsInput,
  chatImagesInput,
  compactInput,
  editMessageInputSchema,
  gitContextsInput,
  lifecycleInput,
  prepareChatDocInput,
  promptContextInputSchema,
  promptTemplateSchema,
  rewindExecuteInput,
  selectionsInput,
  swipeMessageInputSchema,
  uploadChatImageInput,
  workspaceKey,
} from '@hlhaya-porta/core';
import type { startHost } from './host.js';

type Bind = <T extends unknown[]>(
  name: string,
  args: z.ZodType<T>,
  action: (...values: NoInfer<T>) => unknown,
) => void;

const id = z.uuid();
const label = z.string().trim().min(1).max(300);
const text = z.string().min(1).max(256000);
const session = (key: string) => '/api/sessions/' + key;
const run = (key: string) => '/api/runs/' + key;

export function installSessionBridge(
  bind: Bind,
  host: Awaited<ReturnType<typeof startHost>>,
) {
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
          gitContexts: gitContextsInput.optional(),
          images: chatImagesInput.optional(),
          documents: chatDocsInput.optional(),
          useKnowledgeVault: z.boolean().optional(),
          promptContext: promptContextInputSchema.optional(),
          engine: z.enum(['porta-native', 'codex-app-server']).optional(),
          billingFingerprint: z.string().min(1).max(256).optional(),
        })
        .optional(),
    ]),
    (s, turnText, clientTurnId, opts = {}) =>
      host.api(session(s) + '/turns', { text: turnText, clientTurnId, ...opts }),
  );
  bind('run', z.tuple([id]), (r) => host.api(run(r)));
  bind('cancel', z.tuple([id]), (r) => host.api(run(r) + '/cancel', {}));
  bind('sessions', z.tuple([]), () => host.api('/api/sessions'));
  bind('sessionTree', z.tuple([]), () => host.api('/api/sessions/tree'));
  bind('sessionDetail', z.tuple([id]), (s) => host.api(session(s)));
  bind('forkSession', z.tuple([id, z.strictObject({ fromMessageId: id, title: label.optional() })]), (s, p) =>
    host.api(session(s) + '/fork', p),
  );
  bind(
    'editSessionMessage',
    z.tuple([id, id, editMessageInputSchema.shape.text]),
    (s, msgId, msgText) => host.api(session(s) + '/messages/' + msgId + '/edit', { text: msgText }),
  );
  bind(
    'swipeSessionMessage',
    z.tuple([id, id, swipeMessageInputSchema]),
    (s, msgId, payload) => host.api(session(s) + '/messages/' + msgId + '/swipe', payload),
  );
  bind('sessionAction', z.tuple([id, lifecycleInput]), (s, cmd) =>
    host.api(session(s) + '/lifecycle', cmd),
  );
  bind('trashedSessions', z.tuple([]), () => host.api('/api/sessions/trash'));
  bind(
    'searchSessions',
    z.tuple([z.string().max(256), z.int().min(1).max(100).optional()]),
    (query, limit = 30) => {
      const q = new URLSearchParams({ query, limit: String(limit) });
      return host.api('/api/sessions/search?' + q);
    },
  );
  bind('compactSession', z.tuple([id, compactInput.optional()]), (s, req = {}) =>
    host.api(session(s) + '/compact', req),
  );
  bind('compareBranches', z.tuple([id, id]), (left, right) => {
    const q = new URLSearchParams({ left, right });
    return host.api('/api/sessions/compare?' + q);
  });
  bind(
    'searchWorkspaceFiles',
    z.tuple([workspaceKey, z.string().max(256), z.int().min(1).max(50).optional()]),
    (ws, query, limit = 20) => host.api('/api/workspaces/' + ws + '/searchFiles', { query, limit }),
  );
  bind(
    'searchWorkspaceSymbols',
    z.tuple([workspaceKey, z.string().max(256), z.int().min(1).max(50).optional()]),
    (ws, query, limit = 20) => host.api('/api/workspaces/' + ws + '/searchSymbols', { query, limit }),
  );
  bind(
    'findWorkspaceReferences',
    z.tuple([
      workspaceKey,
      z.strictObject({
        symbol: z.string().min(1).max(128),
        subDir: z.string().max(1024).optional(),
        limit: z.int().min(1).max(200).optional(),
      }),
    ]),
    (ws, payload) => host.api('/api/workspaces/' + ws + '/findReferences', payload),
  );
  bind(
    'workspaceDiagnostics',
    z.tuple([
      workspaceKey,
      z
        .strictObject({
          maxItems: z.int().min(1).max(200).optional(),
          includeTsc: z.boolean().optional(),
        })
        .optional(),
    ]),
    (ws, payload = {}) => host.api('/api/workspaces/' + ws + '/diagnostics', payload),
  );
  bind(
    'readGitContext',
    z.tuple([workspaceKey, z.enum(['unstaged', 'staged', 'head'])]),
    (ws, target) => host.api('/api/workspaces/' + ws + '/gitContext', { target }),
  );
  bind('promptTemplates', z.tuple([]), () => host.api('/api/templates'));
  bind(
    'savePromptTemplates',
    z.tuple([z.array(promptTemplateSchema).min(1).max(40)]),
    (items) => host.api('/api/templates', { items }),
  );
  bind('uploadChatImage', z.tuple([uploadChatImageInput]), (payload) =>
    host.api('/api/attachments/image', payload),
  );
  bind('readChatImage', z.tuple([z.string().regex(/^[a-f0-9]{64}$/)]), (sha) =>
    host.api('/api/attachments/image/' + sha),
  );
  bind('prepareChatDocument', z.tuple([prepareChatDocInput]), (payload) =>
    host.api('/api/attachments/document', payload),
  );
  bind('previewRewind', z.tuple([id, id]), (s, fromMessageId) => {
    const q = new URLSearchParams({ fromMessageId });
    return host.api(session(s) + '/rewind?' + q);
  });
  bind('executeRewind', z.tuple([id, rewindExecuteInput]), (s, payload) =>
    host.api(session(s) + '/rewind', payload),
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
}
