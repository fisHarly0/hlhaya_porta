import { createParser } from 'eventsource-parser';
import type { WebContents } from 'electron';
import { z } from 'zod';
import {
  registerCheckProfileInput,
  startTerminalCommandInput,
  workspaceKey,
  writeCheckStdinInput,
} from '@hlhaya-porta/core';
import type { startHost } from './host.js';

type Bind = <T extends unknown[]>(
  name: string,
  args: z.ZodType<T>,
  action: (...values: NoInfer<T>) => unknown,
) => void;

const runId = z.uuid();
const subKey = z.uuid();
const profileId = z.string().regex(/^[a-zA-Z0-9_.-]{1,80}$/);
const wsChecks = (ws: string) => '/api/workspaces/' + ws + '/checks';

class CheckStreamSubscriptions {
  private active = new Map<string, AbortController>();
  constructor(private stream: (wsId: string, runId: string, signal: AbortSignal) => Promise<Response>) {}

  start(id: string, wsId: string, rid: string, target: WebContents) {
    if (this.active.size >= 16 || this.active.has(id)) throw new Error('SUBSCRIPTION_LIMIT');
    const ctrl = new AbortController();
    this.active.set(id, ctrl);
    const emit = (payload: object) => {
      if (!ctrl.signal.aborted && !target.isDestroyed()) {
        target.send('porta:check-stream', id, payload);
      }
    };
    void (async () => {
      try {
        const res = await this.stream(wsId, rid, ctrl.signal);
        if (ctrl.signal.aborted) {
          await res.body?.cancel();
          return;
        }
        if (!res.ok || !res.body || !res.headers.get('content-type')?.startsWith('text/event-stream')) {
          throw new Error('STREAM_UNAVAILABLE');
        }
        let finished = false;
        const parser = createParser({
          onEvent: ({ data }) => {
            const ev = JSON.parse(data) as { type?: string };
            emit({ kind: 'event', value: ev });
            if (ev.type === 'done') finished = true;
          },
        });
        const decoder = new TextDecoder();
        const reader = res.body.getReader();
        try {
          while (!ctrl.signal.aborted) {
            const { value, done } = await reader.read();
            if (done) break;
            parser.feed(decoder.decode(value, { stream: true }));
          }
        } finally {
          reader.releaseLock();
        }
        parser.feed(decoder.decode());
        emit({ kind: 'closed', ...(finished ? {} : { error: 'STREAM_INTERRUPTED' }) });
      } catch {
        emit({ kind: 'closed', error: 'SSE_DISCONNECTED' });
      } finally {
        ctrl.abort();
        if (this.active.get(id) === ctrl) this.active.delete(id);
      }
    })();
  }

  stop(id: string) {
    this.active.get(id)?.abort();
    this.active.delete(id);
  }

  clear() {
    for (const id of [...this.active.keys()]) this.stop(id);
  }
}

export function installCheckBridge(
  bind: Bind,
  host: Awaited<ReturnType<typeof startHost>>,
  getSender: () => WebContents,
) {
  const streams = new CheckStreamSubscriptions(host.checkStream);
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
    'startWorkspaceTerminal',
    z.tuple([workspaceKey, startTerminalCommandInput]),
    (ws, input) => host.api(wsChecks(ws) + '/terminal', input),
  );
  bind(
    'getWorkspaceCheckRun',
    z.tuple([workspaceKey, runId]),
    (ws, rid) => host.api(wsChecks(ws) + '/runs/' + rid),
  );
  bind(
    'writeWorkspaceCheckStdin',
    z.tuple([workspaceKey, runId, writeCheckStdinInput]),
    (ws, rid, input) => host.api(wsChecks(ws) + '/runs/' + rid + '/stdin', input),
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
  bind('checkSubscribe', z.tuple([subKey, workspaceKey, runId]), (id, ws, rid) => {
    streams.start(id, ws, rid, getSender());
  });
  bind('checkUnsubscribe', z.tuple([subKey]), (id) => {
    streams.stop(id);
  });
  return () => streams.clear();
}
