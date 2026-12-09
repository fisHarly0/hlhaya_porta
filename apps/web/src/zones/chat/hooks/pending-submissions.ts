import type { CreateTurnRequest } from "@hlhaya-porta/contracts";
import { portaClient, type DaemonConnectionConfig } from "../../../shared/daemon-client";

type TurnDraft = { kind: "turn"; payload: Omit<CreateTurnRequest, "clientTurnId"> };
type QueueDraft = { kind: "queue"; payload: { text: string; sendNow: boolean; expectedRunId?: string } };
export type SubmissionDraft = TurnDraft | QueueDraft;
type Request =
  | { kind: "turn"; payload: CreateTurnRequest }
  | { kind: "queue"; payload: QueueDraft["payload"] & { clientTurnId: string } };
type Pending = { request: Request; sending: boolean };
type StoragePort = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function scope(cfg: DaemonConnectionConfig, session: string) {
  return "porta.pending.v1." + JSON.stringify([cfg.mode, cfg.mode === "live" ? cfg.baseUrl : "", session]);
}

function restore(raw: string | null): Request | undefined {
  if (!raw) return;
  const row = JSON.parse(raw);
  const p = row?.payload;
  if (!p || typeof p.clientTurnId !== "string" || typeof p.text !== "string") return;
  if (row.kind === "queue" && typeof p.sendNow === "boolean") {
    return { kind: "queue", payload: { text: p.text, clientTurnId: p.clientTurnId, sendNow: p.sendNow, ...(p.expectedRunId ? {expectedRunId:p.expectedRunId} : {}) } };
  }
  if (row.kind === "turn") {
    return {
      kind: "turn",
      payload: {
        text: p.text,
        clientTurnId: p.clientTurnId,
        ...(p.engine !== undefined ? {engine:p.engine} : {}),
        ...(p.billingFingerprint !== undefined ? {billingFingerprint:p.billingFingerprint} : {}),
        model: p.model,
        preferredChannelId: p.preferredChannelId,
        enableReasoning: p.enableReasoning,
        ...(p.selections !== undefined ? {selections: p.selections} : {}),
        ...(p.gitContexts !== undefined ? {gitContexts: p.gitContexts} : {}),
        ...(p.images !== undefined ? {images: p.images} : {}),
        ...(p.documents !== undefined ? {documents: p.documents} : {}),
        ...(p.useKnowledgeVault !== undefined ? {useKnowledgeVault: Boolean(p.useKnowledgeVault)} : {}),
        ...(p.promptContext !== undefined ? {promptContext: p.promptContext} : {}),
      },
    };
  }
}

// 首次发出前保存原始 POST。页面刷新或换分区后，重试仍使用首次的模型、文本、队列语义及 ID。
export function submissionStore(storage?: StoragePort) {
  const entries = new Map<string, Pending>();
  const listeners = new Set<() => void>();
  function get(cfg: DaemonConnectionConfig, session: string) {
    const key = scope(cfg, session);
    if (!entries.has(key)) {
      try {
        const request = restore(storage?.getItem(key) ?? null);
        if (request) entries.set(key, { request, sending: false });
      } catch {
        /* 存储不可用时，本次页面继续保留待确认请求。 */
      }
    }
    return entries.get(key);
  }
  function update(key: string, entry?: Pending) {
    if (entry) entries.set(key, entry);
    else entries.delete(key);
    try {
      if (entry) storage?.setItem(key, JSON.stringify(entry.request));
      else storage?.removeItem(key);
    } catch {
      /* 页面内存中的原始请求仍可安全重试。 */
    }
    for (const tell of listeners) tell();
  }
  async function submit(cfg: DaemonConnectionConfig, session: string, draft?: SubmissionDraft) {
    const previous = get(cfg, session);
    if (previous?.sending || (draft && previous) || (!draft && !previous)) return;
    const key = scope(cfg, session);
    const request =
      previous?.request ??
      ({
        kind: draft!.kind,
        payload: { ...draft!.payload, clientTurnId: crypto.randomUUID() },
      } as Request);
    update(key, { request, sending: true });
    try {
      const receipt =
        request.kind === "turn"
          ? { kind: "turn" as const, run: (await portaClient.createTurn(cfg, session, request.payload)).run }
          : { kind: "queue" as const, item: await portaClient.enqueueTurn(cfg, session, request.payload) };
      update(key);
      return receipt;
    } catch (cause) {
      // 只有这些 Core 响应能证明这次操作被拒绝。网络错误、超时和未知错误都保留原请求。
      const rejected =
        /\b(SESSION_BUSY|QUEUE_FULL|INVALID_RANGE|PREIMAGE_CONFLICT|SELECTION_[A-Z_]+|WORKSPACE_[A-Z_]+|IMAGE_[A-Z_]+|TOO_MANY_[A-Z_]+|UNSUPPORTED_[A-Z_]+|BINARY_[A-Z_]+|FILE_TOO_LARGE|INVALID_REQUEST|SESSION_NOT_FOUND|TURN_ID_RESERVED|IDEMPOTENCY_CONFLICT|UNAUTHORIZED|SAFE_MODE|ENGINE_UNAVAILABLE|ENGINE_OPTION_CONFLICT|BILLING_FINGERPRINT_CHANGED)\b/.test(
          String(cause),
        );
      update(key, rejected ? undefined : { request, sending: false });
      throw cause;
    }
  }
  return {
    get,
    submit,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

function tabStorage() {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}
export const pendingSubmissions = submissionStore(tabStorage());
