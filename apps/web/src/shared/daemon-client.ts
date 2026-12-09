import type {
  ApiEnvelope,
  ApprovalRequest,
  ConversationTreeNode,
  CreateTurnRequest,
  ForkSessionRequest,
  GitCommitDetail,
  GitGraphSnapshot,
  HealthStatusPayload,
  QueuedInputItem,
  RunRecord,
  SessionDetail,
  SessionSummary,
  SwipeMessageRequest,
  TurnAcceptedResponse,
} from "@hlhaya-porta/contracts";
import {
  normalizeQueueItem,
  type DaemonConnectionConfig,
  type DesktopHostStatus,
  type PortaDesktopBridge,
  type QueueEntryView,
  type QueueOperation,
  type RuntimeDaemonEvent,
} from "./desktop-bridge";

export * from "./desktop-bridge";

function authHeaders(bootToken: string): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (bootToken.trim()) {
    headers["X-Porta-Token"] = bootToken.trim();
  }
  return headers;
}

export async function requestEnvelope<T>(
  cfg: DaemonConnectionConfig,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`${cfg.baseUrl.replace(/\/$/, "")}${path}`, {
    ...init,
    headers: {
      ...authHeaders(cfg.bootToken),
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
  const body = (await res.json()) as ApiEnvelope<T>;
  if (!body.ok) {
    throw new Error(`[${body.error.code}] ${body.error.message}`);
  }
  return body.data;
}

export function requireBridge(): PortaDesktopBridge {
  if (!window.porta) {
    throw new Error("[BRIDGE_UNAVAILABLE] 当前不在 Electron 桌面宿主内，无法调用 window.porta");
  }
  return window.porta;
}

/**
 * 统一双通道客户端（Electron window.porta 窄桥 + Web X-Porta-Token HTTP/SSE）
 * 严格红线：绝不将任何鉴权令牌拼入 URL Query。
 */
export const portaClient = {
  async pickWorkspace(cfg: DaemonConnectionConfig) {
    if (cfg.mode !== "desktop") throw new Error("只有桌面宿主可以授权本机目录");
    return requireBridge().pickWorkspace();
  },
  async probeStatus(cfg: DaemonConnectionConfig): Promise<DesktopHostStatus> {
    if (cfg.mode === "desktop") return requireBridge().status();
    const health = await requestEnvelope<HealthStatusPayload>(cfg, "/health", { method: "GET" });
    return { health, refs: [], trustedRoots: [] };
  },

  async fetchTree(cfg: DaemonConnectionConfig): Promise<ConversationTreeNode[]> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      return bridge.sessionTree();
    }
    return requestEnvelope<ConversationTreeNode[]>(cfg, "/api/sessions/tree", { method: "GET" });
  },

  async fetchSessions(cfg: DaemonConnectionConfig): Promise<SessionSummary[]> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      return bridge.sessions();
    }
    return requestEnvelope<SessionSummary[]>(cfg, "/api/sessions", { method: "GET" });
  },

  async fetchSession(cfg: DaemonConnectionConfig, sessionId: string): Promise<SessionDetail> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      return bridge.sessionDetail(sessionId);
    }
    return requestEnvelope<SessionDetail>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}`,
      { method: "GET" },
    );
  },

  async createSession(
    cfg: DaemonConnectionConfig,
    payload: { title: string; model?: string; workspacePath?: string },
  ): Promise<SessionDetail> {
    const {title,...options} = payload;
    const summary = cfg.mode === "desktop"
      ? await requireBridge().createSession(title,options)
      : await requestEnvelope<SessionSummary>(cfg,"/api/sessions",{method:"POST",body:JSON.stringify(payload)});
    return portaClient.fetchSession(cfg,summary.id);
  },

  async forkSession(
    cfg: DaemonConnectionConfig,
    sessionId: string,
    payload: ForkSessionRequest,
  ): Promise<SessionDetail> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      return bridge.forkSession(sessionId, payload);
    }
    return requestEnvelope<SessionDetail>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/fork`,
      { method: "POST", body: JSON.stringify(payload) },
    );
  },

  async createTurn(
    cfg: DaemonConnectionConfig,
    sessionId: string,
    payload: CreateTurnRequest,
  ): Promise<TurnAcceptedResponse> {
    if (cfg.mode === "desktop") {
      return requireBridge().turn(sessionId, payload.text, payload.clientTurnId, {
        model: payload.model,
        ...(payload.engine ? {engine:payload.engine} : {}),
        ...(payload.billingFingerprint ? {billingFingerprint:payload.billingFingerprint} : {}),
        preferredChannelId: payload.preferredChannelId,
        enableReasoning: payload.enableReasoning,
        ...(payload.selections?.length ? { selections: payload.selections } : {}),
        ...(payload.gitContexts?.length ? { gitContexts: payload.gitContexts } : {}),
        ...(payload.images?.length ? { images: payload.images } : {}),
        ...(payload.documents?.length ? { documents: payload.documents } : {}),
        ...(payload.useKnowledgeVault ? { useKnowledgeVault: true } : {}),
        ...(payload.promptContext ? { promptContext: payload.promptContext } : {}),
      });
    }
    return requestEnvelope<TurnAcceptedResponse>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/turns`,
      { method: "POST", body: JSON.stringify(payload) },
    );
  },

  async editMessage(
    cfg: DaemonConnectionConfig,
    sessionId: string,
    messageId: string,
    text: string,
  ): Promise<SessionDetail> {
    if (cfg.mode === "desktop") {
      return requireBridge().editSessionMessage(sessionId, messageId, text);
    }
    return requestEnvelope<SessionDetail>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}/edit`,
      { method: "POST", body: JSON.stringify({ text }) },
    );
  },

  async swipeMessage(
    cfg: DaemonConnectionConfig,
    sessionId: string,
    messageId: string,
    payload: SwipeMessageRequest,
  ): Promise<SessionDetail> {
    if (cfg.mode === "desktop") {
      return requireBridge().swipeSessionMessage(sessionId, messageId, payload);
    }
    return requestEnvelope<SessionDetail>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}/swipe`,
      { method: "POST", body: JSON.stringify(payload) },
    );
  },

  async getRun(cfg: DaemonConnectionConfig, runId: string): Promise<RunRecord> {
    if (cfg.mode === "desktop") return requireBridge().run(runId);
    return requestEnvelope<RunRecord>(cfg, `/api/runs/${encodeURIComponent(runId)}`, {
      method: "GET",
    });
  },

  async cancelRun(cfg: DaemonConnectionConfig, runId: string): Promise<RunRecord> {
    if (cfg.mode === "desktop") return requireBridge().cancel(runId);
    return requestEnvelope<RunRecord>(cfg, `/api/runs/${encodeURIComponent(runId)}/cancel`, {
      method: "POST",
      body: "{}",
    });
  },

  async listQueue(cfg: DaemonConnectionConfig, sessionId: string): Promise<QueueEntryView[]> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      return (await bridge.listQueue(sessionId)).map(normalizeQueueItem);
    }
    const items = await requestEnvelope<QueuedInputItem[]>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/queue`,
      { method: "GET" },
    );
    return items.map(normalizeQueueItem);
  },

  async enqueueTurn(
    cfg: DaemonConnectionConfig,
    sessionId: string,
    payload: { clientTurnId: string; text: string; sendNow?: boolean; expectedRunId?:string },
  ): Promise<QueueEntryView> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      return normalizeQueueItem(await bridge.enqueue(sessionId, payload));
    }
    const item = await requestEnvelope<QueuedInputItem>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/queue`,
      { method: "POST", body: JSON.stringify(payload) },
    );
    return normalizeQueueItem(item);
  },

  async queueAction(
    cfg: DaemonConnectionConfig,
    sessionId: string,
    entryId: string,
    action: QueueOperation,
    expectedRunId?: string,
  ): Promise<QueueEntryView> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      return normalizeQueueItem(await bridge.queueAction(sessionId, entryId, action, expectedRunId));
    }
    const item = await requestEnvelope<QueuedInputItem>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(entryId)}/${action}`,
      { method: "POST", body: JSON.stringify({expectedRunId}) },
    );
    return normalizeQueueItem(item);
  },

  async getApproval(cfg: DaemonConnectionConfig, approvalId: string): Promise<ApprovalRequest> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      return bridge.getApproval(approvalId);
    }
    return requestEnvelope<ApprovalRequest>(
      cfg,
      `/api/approvals/${encodeURIComponent(approvalId)}`,
      { method: "GET" },
    );
  },

  async decideApproval(
    cfg: DaemonConnectionConfig,
    approvalId: string,
    approve: boolean,
  ): Promise<ApprovalRequest> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      return bridge.decideApproval(approvalId, approve);
    }
    return requestEnvelope<ApprovalRequest>(
      cfg,
      `/api/approvals/${encodeURIComponent(approvalId)}/decision`,
      { method: "POST", body: JSON.stringify({ approve }) },
    );
  },

  async fetchGitHistory(
    cfg: DaemonConnectionConfig,
    sessionId: string,
    options?: { limit?: number; cursor?: string },
  ): Promise<GitGraphSnapshot> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      return bridge.gitHistory(sessionId, options);
    }
    const params = new URLSearchParams();
    params.set("limit", String(options?.limit ?? 50));
    if (options?.cursor) params.set("cursor", options.cursor);
    return requestEnvelope<GitGraphSnapshot>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/git/history?${params.toString()}`,
      { method: "GET" },
    );
  },

  async fetchGitCommit(
    cfg: DaemonConnectionConfig,
    sessionId: string,
    sha: string,
  ): Promise<GitCommitDetail> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      return bridge.gitCommit(sessionId, sha);
    }
    return requestEnvelope<GitCommitDetail>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/git/commits/${encodeURIComponent(sha)}`,
      { method: "GET" },
    );
  },

  async saveCredential(
    cfg: DaemonConnectionConfig,
    ref: string,
    secretValue: string,
  ): Promise<void> {
    if (cfg.mode === "desktop") {
      await requireBridge().saveCredential(ref, secretValue);
      return;
    }
    if (cfg.mode === "live") {
      throw new Error(
        "纯浏览器 HTTP 模式不接收明文凭据；请在 Electron 桌面宿主内通过 Windows DPAPI 窄桥写入。",
      );
    }
  },

  async subscribeRunEvents(
    cfg: DaemonConnectionConfig,
    runId: string,
    onEvent: (ev: RuntimeDaemonEvent) => void,
    signal: AbortSignal,
    onSnapshotSequence?: (seq: number) => void,
  ): Promise<void> {
    if (signal.aborted) return;
    if (cfg.mode === "desktop") {
      await new Promise<void>((resolve,reject)=>{
        const dispose = requireBridge().subscribeRunEvents(runId,onEvent,{
          onOpen:onSnapshotSequence,
          onClose(error){signal.removeEventListener("abort",abort); if(error) reject(new Error(error)); else resolve();}
        });
        function abort(){dispose();signal.removeEventListener("abort",abort);resolve();}
        signal.addEventListener("abort",abort,{once:true});
        if (signal.aborted) abort();
      });
      return;
    }
    const res = await fetch(
      `${cfg.baseUrl.replace(/\/$/, "")}/api/runs/${encodeURIComponent(runId)}/events`,
      {
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          ...(cfg.bootToken.trim() ? { "X-Porta-Token": cfg.bootToken.trim() } : {}),
        },
        signal,
      },
    );
    if (!res.ok || !res.body) {
      throw new Error(`SSE 订阅失败 (HTTP ${res.status})`);
    }
    const seqHeader = res.headers.get("x-porta-sequence");
    if (seqHeader !== null && onSnapshotSequence) {
      const parsedSeq = Number(seqHeader);
      if (Number.isFinite(parsedSeq)) onSnapshotSequence(parsedSeq);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finished = false;
    try {

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        for (const line of frame.split("\n")) {
          if (line.startsWith("data:")) {
            const rawJson = line.slice(5).trim();
            if (rawJson) { const event = JSON.parse(rawJson) as RuntimeDaemonEvent; onEvent(event); finished ||= event.type === "run_finished"; }
          }
        }
      }
    }
    if (!finished && !signal.aborted) throw new Error("SSE_DISCONNECTED");
    } finally { await reader.cancel().catch(()=>{}); reader.releaseLock(); }
  },
};

export const liveDaemonApi = portaClient;
