import type { ServerResponse } from 'node:http';
import type {
  ChatMessagePart,
  CreateTurnRequest,
  DaemonEvent,
  ModelFinishReason,
  RelayStreamEvent,
  RunRecord,
} from '@hlhaya-porta/contracts';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { Store, type Terminal } from './store.js';

// 网络回合可能恰好撞上另一个连接的短写锁。释放事件循环后只重试当前 SQLite 写入。
async function persist<T>(write: () => T): Promise<T> {
  for (;;) {
    try {
      return write();
    } catch (e) {
      if ((e as { errcode?: number }).errcode !== 5) throw e;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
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
  constructor(
    private store: Store,
    private gateway: RelayGateway,
  ) {}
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
    if (r) this.publish(finished(r));
    return r;
  }
  start(r: RunRecord, input: CreateTurnRequest) {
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
        const messages = this.store.messages(r.sessionId, true);
        const onEvent = (event: RelayStreamEvent) => {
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
        await this.gateway.invoke(
          {
            requestId: r.runId,
            runId: r.runId,
            sessionId: r.sessionId,
            model: r.model,
            messages,
            preferredChannelId: input.preferredChannelId,
            enableReasoning: input.enableReasoning,
          },
          {
            signal: controller.signal,
            onEvent: (event) => persist(() => onEvent(event)),
            onDispatch: (entry) => persist(() => this.store.log(entry)),
            onAttempt: (entry) => persist(() => this.store.log(entry)),
          },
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
    for (const [id, task] of this.active) {
      this.end(id, 'interrupted', undefined, 'DAEMON_SHUTDOWN');
      task.controller.abort();
    }
    await Promise.all([...this.active.values()].map((a) => a.done));
    for (const set of this.listeners.values()) for (const res of set) res.end();
  }
}
