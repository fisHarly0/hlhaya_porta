import { z } from 'zod';
import { registerCheckProfileInput, workspaceKey } from '@hlhaya-porta/core';
import type { startHost } from './host.js';

type Bind = <T extends unknown[]>(
  name: string,
  args: z.ZodType<T>,
  action: (...values: NoInfer<T>) => unknown,
) => void;

const runId = z.uuid();
const profileId = z.string().regex(/^[a-zA-Z0-9_.-]{1,80}$/);
const wsChecks = (ws: string) => '/api/workspaces/' + ws + '/checks';

export function installCheckBridge(
  bind: Bind,
  host: Awaited<ReturnType<typeof startHost>>,
) {
  bind('workspaceChecks', z.tuple([workspaceKey]), (ws) => host.api(wsChecks(ws)));
  bind(
    'saveWorkspaceCheckProfile',
    z.tuple([workspaceKey, registerCheckProfileInput]),
    (ws, input) => host.api(wsChecks(ws) + '/profiles', input),
  );
  bind(
    'deleteWorkspaceCheckProfile',
    z.tuple([workspaceKey, profileId]),
    (ws, pid) => host.api(wsChecks(ws) + '/profiles/' + encodeURIComponent(pid) + '/delete', {}),
  );
  bind(
    'startWorkspaceCheck',
    z.tuple([workspaceKey, profileId]),
    (ws, pid) => host.api(wsChecks(ws) + '/run', { profileId: pid }),
  );
  bind(
    'getWorkspaceCheckRun',
    z.tuple([workspaceKey, runId]),
    (ws, rid) => host.api(wsChecks(ws) + '/runs/' + rid),
  );
  bind(
    'cancelWorkspaceCheckRun',
    z.tuple([workspaceKey, runId]),
    (ws, rid) => host.api(wsChecks(ws) + '/runs/' + rid + '/cancel', {}),
  );
  bind(
    'handoffWorkspaceCheckFailure',
    z.tuple([workspaceKey, runId]),
    (ws, rid) => host.api(wsChecks(ws) + '/runs/' + rid + '/handoff', {}),
  );
}
