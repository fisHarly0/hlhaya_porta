import type { ServerResponse } from 'node:http';
import type {
  ChatMessage,
  ChatMessagePart,
  CreateTurnRequest,
  DaemonEvent,
  ModelFinishReason,
  RelayStreamEvent,
  RunRecord,
} from '@hlhaya-porta/contracts';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { Store, type Terminal } from './store.js';

import type { Engines } from './engine-service.js';
import type { EngineProgram } from './engine-program.js';
import { ToolLoop, persist } from './tool-loop.js';
import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
const terminal = (r: RunRecord) => r.status !== 'running' && r.status !== 'waiting_approval';
type LiveEvent = Exclude<DaemonEvent, { type: 'media_job_updated' | 'compaction_completed' }>;
type Fields<T> = T extends unknown ? Omit<T, 'sequence' | 'at' | 'sessionId' | 'runId'> : never;
function finished(r: RunRecord): LiveEvent {
  if (!terminal(r)) throw new Error('Run still active');
  return {
    sequence: r.lastEventSequence,
    at: r.finishedAt!,
    sessionId: r.sessionId,
    runId: r.runId,
    type: 'run_finished',
    messageId: r.assistantMessageId,
    status: r.status as Terminal,
    finishReason: r.finishReason,
    errorCode: r.errorCode,
    error: r.errorMessage,
  };
}
export class Runs {
  private readonly active = new Map<string, { controller: AbortController; done: Promise<void> }>();
  private readonly listeners = new Map<string, Set<ServerResponse>>();
  readonly loop: ToolLoop;
  private closing = false;
  constructor(
    private store: Store,
    gateway: RelayGateway,
    busFor: (id: string) => CapabilityBus | undefined,
    memoryPrefix?: (id: string) => Promise<string | undefined>,
    readonly engines?: Engines,
    hydrateMessages?: (messages: ChatMessage[]) => Promise<ChatMessage[]>,
  ) {
    this.loop = new ToolLoop(store, gateway, busFor, memoryPrefix, hydrateMessages);
  }
  private send(res: ServerResponse, e: LiveEvent) {
    if (res.destroyed) return;
    const frame = 'id: ' + e.sequence + '\ndata: ' + JSON.stringify(e) + '\n\n';
    if (res.writableLength + Buffer.byteLength(frame) > 128 * 1024) {
      res.destroy();
      return;
    }
    res.write(frame);
    if (e.type === 'run_finished') res.end();
  }
  private publish(e: LiveEvent) {
    for (const res of this.listeners.get(e.runId) ?? []) this.send(res, e);
  }
  subscribe(id: string, res: ServerResponse) {
    const r = this.store.run(id);
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      'x-porta-sequence': String(r.lastEventSequence),
    });
    res.flushHeaders();
    if (terminal(r)) {
      this.send(res, finished(r));
      return;
    }
    const set = this.listeners.get(id) ?? new Set();
    this.listeners.set(id, set);
    set.add(res);
    const timer = setInterval(() => {
      if (res.writableLength > 128 * 1024) res.destroy();
      else res.write(': keepalive\n\n');
    }, 15000);
    res.once('close', () => {
      clearInterval(timer);
      set.delete(res);
      if (!set.size) this.listeners.delete(id);
    });
  }
  private emit(r: RunRecord, event: Fields<LiveEvent>, part?: ChatMessagePart) {
    const fresh = this.store.event(r.runId, part);
    if (!fresh) return;
    this.publish({
      ...event,
      sequence: fresh.lastEventSequence,
      sessionId: r.sessionId,
      runId: r.runId,
      at: new Date().toISOString(),
    });
  }
  private end(id: string, status: Terminal, reason?: ModelFinishReason, code?: string) {
    const r = this.store.finish(id, status, reason, code);
    if (r) {
      this.publish(finished(r));
      if (status === 'completed') {
        if(r.engine==='codex-app-server'){
          this.store.workflow.hold(r.sessionId,r.runId);
          this.store.workflow.releaseFallbacks(r.sessionId,r.runId);
        }
        this.pump(r.sessionId);
      }
    }
    return r;
  }
  pump(id: string) {
    if (this.closing) return;
    const next = this.store.workflow.next(id);
    if (next) this.start(next.run, next.input);
  }
  start(r: RunRecord, input: CreateTurnRequest, frozen?: EngineProgram) {
    const controller = new AbortController();
    const done = Promise.resolve()
      .then(async () => {
        await persist(() =>
          this.emit(r, {
            type: 'run_started',
            userMessageId: r.userMessageId,
            assistantMessageId: r.assistantMessageId,
          }),
        );
        const onEvent = (r: RunRecord, event: RelayStreamEvent) => {
          const messageId = r.assistantMessageId;
          switch (event.type) {
            case 'output_started':
              this.store.markOutput(r.runId, event.attempt, event.ttftMs);
              break;
            case 'channel_selected':
              if (event.attempt === 1)
                this.emit(r, { type: 'channel_switched', toChannelId: event.channelId, attempt: 1 });
              break;
            case 'channel_failover':
              this.emit(r, {
                type: 'channel_switched',
                fromChannelId: event.fromChannelId,
                toChannelId: event.toChannelId,
                attempt: event.attempt,
                reason: event.reason,
              });
              break;
            case 'text_delta':
              this.emit(
                r,
                { type: 'text_delta', messageId, delta: event.delta },
                { type: 'text', text: event.delta, providerMeta: event.providerMeta },
              );
              break;
            case 'reasoning_delta':
              this.emit(
                r,
                { type: 'reasoning_delta', messageId, delta: event.delta },
                { type: 'reasoning', text: event.delta, providerMeta: event.providerMeta },
              );
              break;
            case 'stream_reset':
              this.emit(r, { type: 'stream_reset', reason: event.reason, messageId });
              break;
            case 'tool_call':
              this.emit(
                r,
                {
                  type: 'tool_activity',
                  status: 'requested',
                  messageId,
                  toolName: event.toolName,
                  toolCallId: event.toolCallId,
                  summary: '已解析调用，等待工具结果',
                },
                {
                  type: 'tool_call',
                  toolName: event.toolName,
                  toolCallId: event.toolCallId,
                  toolArgsJson: event.argsJson,
                  providerMeta: event.providerMeta,
                },
              );
              break;
            case 'completed':
              this.end(r.runId, 'completed', event.finishReason);
              break;
            case 'error':
              this.end(
                r.runId,
                event.code === 'CANCELLED'
                  ? 'cancelled'
                  : event.afterOutputStarted
                    ? 'interrupted'
                    : 'failed',
                undefined,
                event.code,
              );
              break;
          }
        };
        if(input.engine==='codex-app-server' && this.engines) {
          await this.engines.invoke({sid:r.sessionId,runId:r.runId,text:input.text,
            fingerprint:input.billingFingerprint!,role:'planner',model:input.model,frozen,
            signal:controller.signal,delta:(kind,delta)=>onEvent(r,{type:kind==='text'?'text_delta':'reasoning_delta',delta}),
            ask:async(call,proposal,approvalSignal)=>{
              const a=this.store.workflow.proposeEngine(r,call,proposal);
              return this.loop.waitForApproval(a,approvalSignal,async approval=>this.emit(r,{type:'approval_requested',approval}));
            }});
          this.end(r.runId,'completed','stop');return;
        }
        await this.loop.run(
          r,
          input,
          controller.signal,
          (run, event) => persist(() => onEvent(run, event)),
          (run, step) =>
            persist(() =>
              this.emit(run, { type: 'model_step_started', step, messageId: run.assistantMessageId }),
            ),
          (run, approval) => persist(() => this.emit(run, { type: 'approval_requested', approval })),
          (run, t, status, output) =>
            persist(() =>
              this.emit(run, {
                type: 'tool_activity',
                toolName: t.toolName,
                toolCallId: t.toolCallId,
                messageId: run.assistantMessageId,
                status,
                summary: output.summary,
                anchors: output.anchors,
              }),
            ),
        );
      })
      .catch(async () => {
        await persist(() => this.end(r.runId, 'failed', 'error', 'RUN_FAILURE'));
      })
      .finally(() => this.active.delete(r.runId));
    this.active.set(r.runId, { controller, done });
  }
  cancel(id: string) {
    const r = this.store.run(id);
    if (terminal(r)) return r;
    const updated = this.end(id, 'cancelled', undefined, 'CANCELLED');
    this.active.get(id)?.controller.abort();
    return updated ?? this.store.run(id);
  }
  async close() {
    this.closing = true;
    for (const [id, task] of this.active) {
      this.end(id, 'interrupted', undefined, 'DAEMON_SHUTDOWN');
      task.controller.abort();
    }
    await Promise.all([...this.active.values()].map((a) => a.done));
    for (const set of this.listeners.values()) for (const res of set) res.end();
  }
}
