import type { SessionDetail } from "@hlhaya-porta/contracts";
import { portaClient, type DaemonConnectionConfig } from "../../../shared/daemon-client";

function retryDelay(signal: AbortSignal, ms: number) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    if (signal.aborted) done();
  });
}

// Core 只提供当前快照。订阅期间合并未读的文本帧，每 100ms 最多发起一次整会话读取。
export async function watchRun(
  conn: DaemonConnectionConfig,
  run: string,
  signal: AbortSignal,
  loadSnapshot: () => Promise<SessionDetail>,
  report: (message: string) => void,
) {
  let backoff = 100;
  while (!signal.aborted) {
    let covered = -1,
      wanted = -1,
      nextReadAt = 0;
    let pending: Promise<void> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failed = false,
      urgent = false;
    const attempt = new AbortController();
    const stop = () => {
      clearTimeout(timer);
      attempt.abort();
    };
    signal.addEventListener("abort", stop, { once: true });
    function pump() {
      if (pending || attempt.signal.aborted || wanted <= covered) return;
      const delay = nextReadAt - performance.now();
      if (!urgent && delay > 0) {
        if (timer === undefined)
          timer = setTimeout(() => {
            timer = undefined;
            pump();
          }, delay);
        return;
      }
      clearTimeout(timer);
      timer = undefined;
      urgent = false;
      nextReadAt = performance.now() + 100;
      pending = (async () => {
        try {
          const detail = await loadSnapshot();
          const record = detail.runs.find((r) => r.runId === run);
          if (!record || record.lastEventSequence <= covered) throw new Error("会话快照落后");
          covered = record.lastEventSequence;
        } catch {
          failed = true;
          stop();
        } finally {
          pending = undefined;
          pump();
        }
      })();
    }
    function request(sequence: number, immediate: boolean) {
      if (sequence <= covered) return;
      wanted = Math.max(wanted, sequence);
      urgent ||= immediate;
      pump();
    }
    try {
      await portaClient.subscribeRunEvents(
        conn,
        run,
        (event) => request(event.sequence, event.type !== "text_delta" && event.type !== "reasoning_delta"),
        attempt.signal,
        (seq) => request(seq, true),
      );
      // 正常 EOF 前必须追上最后一个终态帧；正在进行的读可能早于该帧。
      while (!attempt.signal.aborted && covered < wanted) {
        urgent = true;
        pump();
        await pending;
      }
    } catch {
      failed = true;
    } finally {
      stop();
      signal.removeEventListener("abort", stop);
      if (pending) await pending;
    }
    if (!failed || signal.aborted) return;
    report("事件流已断开，正在重订并核对快照");
    await retryDelay(signal, backoff);
    backoff = Math.min(3000, backoff * 2);
  }
}
