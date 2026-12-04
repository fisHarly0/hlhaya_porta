import { createParser } from 'eventsource-parser';
import type { WebContents } from 'electron';
import { z } from 'zod';

const frame = z.object({ sequence: z.int().nonnegative(), runId: z.uuid(), type: z.string() }).loose();
export class Subscriptions {
  private active = new Map<string, { ctrl: AbortController; frames: Map<number, number>; bytes: number }>();
  ack(id: string, seq: number) {
    const sub = this.active.get(id);
    const size = sub?.frames.get(seq);
    if (sub && size !== undefined) {
      sub.frames.delete(seq);
      sub.bytes -= size;
    }
  }
  constructor(
    private contents: WebContents,
    private stream: (run: string, signal: AbortSignal) => Promise<Response>,
  ) {}
  start(id: string, run: string, target: WebContents = this.contents) {
    if (this.active.size >= 32 || this.active.has(id)) throw new Error('SUBSCRIPTION_LIMIT');
    const ctrl = new AbortController();
    const sub = { ctrl, frames: new Map<number, number>(), bytes: 0 };
    this.active.set(id, sub);
    const emit = (payload: object) => {
      if (!ctrl.signal.aborted && !target.isDestroyed())
        target.send('porta:stream', id, payload);
    };
    void (async () => {
      try {
        const res = await this.stream(run, ctrl.signal);
        if (ctrl.signal.aborted) {
          await res.body?.cancel();
          return;
        }
        const seq = res.headers.get('x-porta-sequence');
        if (
          !res.ok ||
          !res.body ||
          !res.headers.get('content-type')?.startsWith('text/event-stream') ||
          seq === null ||
          !/^\d+$/.test(seq)
        )
          throw new Error();
        emit({ kind: 'open', sequence: Number(seq) });
        let terminal = false;
        const parser = createParser({
          onEvent: ({ data }) => {
            const value = frame.parse(JSON.parse(data));
            if (value.runId !== run) throw new Error();
            const size = Buffer.byteLength(data);
            if (sub.frames.size >= 64 || size + sub.bytes > 128 * 1024 || sub.frames.has(value.sequence))
              throw new Error('SLOW_SUBSCRIBER');
            sub.frames.set(value.sequence, size);
            sub.bytes += size;
            emit({ kind: 'event', value });
            terminal ||= value.type === 'run_finished';
          },
        });
        const decoder = new TextDecoder();
        const reader = res.body.getReader();
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            parser.feed(decoder.decode(value, { stream: true }));
          }
        } finally {
          reader.releaseLock();
        }
        parser.feed(decoder.decode());
        if (!terminal) throw new Error();
        emit({ kind: 'closed' });
      } catch {
        emit({ kind: 'closed', error: 'SSE_DISCONNECTED' });
      } finally {
        ctrl.abort();
        if (this.active.get(id) === sub) this.active.delete(id);
      }
    })();
  }
  stop(id: string) {
    this.active.get(id)?.ctrl.abort();
    this.active.delete(id);
  }
  clear() {
    for (const id of this.active.keys()) this.stop(id);
  }
}
