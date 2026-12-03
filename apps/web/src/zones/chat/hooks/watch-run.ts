import type { SessionDetail } from "@hlhaya-porta/contracts";
import { portaClient, type DaemonConnectionConfig } from "../../../shared/daemon-client";

// Core 的帧不重放。合并同时到达的分片，只发布完整快照，避免快照与增量拼接两次。
export async function watchRun(conn: DaemonConnectionConfig, session: string, run: string,
  signal: AbortSignal, apply: (detail:SessionDetail)=>void, failure:(message:string)=>void) {
  let covered = -1, pending: Promise<void> | undefined, wanted = -1;
  async function sync(sequence: number) {
    wanted = Math.max(wanted,sequence);
    if (!pending) pending = (async () => {
      do {
        const detail = await portaClient.fetchSession(conn,session);
        if (signal.aborted) return;
        const record = detail.runs.find(r=>r.runId===run);
        if (!record || record.lastEventSequence < wanted && record.lastEventSequence <= covered) throw new Error("快照序号落后");
        covered = record.lastEventSequence;
        apply(detail);
      } while (!signal.aborted && covered < wanted);
    })().finally(()=>{pending=undefined;});
    return pending;
  }
  let backoff = 100;
  while (!signal.aborted) {
    const attempt = new AbortController();
    const stop = ()=>attempt.abort();
    signal.addEventListener("abort",stop,{once:true});
    let failed = false;
    const update = (seq:number) => {
      if (seq<=covered || signal.aborted) return;
      void sync(seq).catch(()=>{failed=true;stop();});
    };
    try {
      await portaClient.subscribeRunEvents(conn,run,e=>update(e.sequence),attempt.signal,seq=>{backoff=100;update(seq);});
      if (pending) await pending;
      if (!failed || signal.aborted) return;
    } catch { if (signal.aborted) return; }
    finally { signal.removeEventListener("abort",stop); }
    failure("事件流已断开，正在重订并核对快照");
    await new Promise<void>(resolve=>{ const finish=()=>{clearTimeout(timer);signal.removeEventListener("abort",finish);resolve();};
      const timer=setTimeout(finish,backoff);signal.addEventListener("abort",finish,{once:true}); if(signal.aborted) finish(); });
    backoff = Math.min(3000,backoff*2);
  }
}
