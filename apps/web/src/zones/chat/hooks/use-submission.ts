import { useState, useSyncExternalStore } from "react";
import type { SessionDetail } from "@hlhaya-porta/contracts";
import type { DaemonConnectionConfig } from "../../../shared/daemon-client";
import { stripTavernEnvelope } from "../tavern/tavernSessionBridge";
import { pendingSubmissions, type SubmissionDraft } from "./pending-submissions";

type Receipt = NonNullable<Awaited<ReturnType<typeof pendingSubmissions.submit>>>;
export function applyReceipt(session: SessionDetail, receipt: Receipt): SessionDetail {
  if (receipt.kind === "queue") {
    const kept = session.queuedInputs.filter((q) => q.id !== receipt.item.id);
    return { ...session, queuedInputs: receipt.item.state === "queued" ? [...kept, receipt.item] : kept };
  }
  const { run } = receipt;
  const index = session.runs.findIndex((r) => r.runId === run.runId);
  if (index !== -1 && session.runs[index].lastEventSequence > run.lastEventSequence) return session;
  const runs = index === -1 ? [...session.runs, run] : session.runs.map((r, i) => (i === index ? run : r));
  if ((session.activeRunId && session.activeRunId !== run.runId) || (index !== -1 && index < runs.length - 1))
    return { ...session, runs };
  const active = run.status === "running" || run.status === "waiting_approval";
  return { ...session, runs, activeRunId: active ? run.runId : undefined, runStatus: run.status };
}

export function useSubmission(
  cfg: DaemonConnectionConfig,
  session: string,
  accepted: (session: string, receipt: Receipt) => void,
  refresh: (session: string) => Promise<SessionDetail>,
  notice: (message: string) => void,
  restoreDraft: (text: string) => void,
) {
  const pending = useSyncExternalStore(pendingSubmissions.subscribe, () =>
    pendingSubmissions.get(cfg, session),
  );
  const [missingSnapshot, setMissingSnapshot] = useState("");
  async function refreshAccepted(id: string) {
    try {
      await refresh(id);
      setMissingSnapshot((prev) => (prev === id ? "" : prev));
    } catch {
      setMissingSnapshot(id);
      notice("请求已受理，暂时无法读取详情。可重新读取会话。");
    }
  }
  async function submit(draft?: SubmissionDraft, overrideSessionId?: string) {
    const targetSession = overrideSessionId || session;
    if (!targetSession) return;
    const text = draft?.payload.text ?? pending?.request.payload.text ?? "";
    let receipt: Receipt | undefined;
    try {
      receipt = await pendingSubmissions.submit(cfg, targetSession, draft);
    } catch (e) {
      if (pendingSubmissions.get(cfg, targetSession)) {
        notice("尚未收到提交回执，可用原发送编号重试。");
      } else {
        restoreDraft(stripTavernEnvelope(text));
        notice(`请求被拒绝：${e instanceof Error ? e.message : String(e)}`);
      }
      return;
    }
    if (!receipt) return;
    accepted(targetSession, receipt);
    notice(
      receipt.kind === "turn" ? `已受理 Run ${receipt.run.runId}。` : `已登记队列项 ${receipt.item.id}。`,
    );
    await refreshAccepted(targetSession);
  }
  return {
    pending,
    submit,
    canRefresh: missingSnapshot === session && Boolean(session),
    refresh: () => refreshAccepted(session),
  };
}
