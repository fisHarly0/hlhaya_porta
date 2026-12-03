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
  TurnAcceptedResponse,
} from "@hlhaya-porta/contracts";
import {
  normalizeQueueItem,
  type ApprovalDecisionResponse,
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

async function requestEnvelope<T>(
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

function requireBridge(): PortaDesktopBridge {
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
  async probeStatus(cfg: DaemonConnectionConfig): Promise<DesktopHostStatus> {
    if (cfg.mode === "desktop") return requireBridge().status();
    const health = await requestEnvelope<HealthStatusPayload>(cfg, "/health", { method: "GET" });
    return { health, refs: [] };
  },

  async fetchTree(cfg: DaemonConnectionConfig): Promise<ConversationTreeNode[]> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      return bridge.sessionTree ? bridge.sessionTree() : [];
    }
    return requestEnvelope<ConversationTreeNode[]>(cfg, "/api/sessions/tree", { method: "GET" });
  },

  async fetchSessions(cfg: DaemonConnectionConfig): Promise<SessionSummary[]> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      return bridge.sessions ? bridge.sessions() : [];
    }
    return requestEnvelope<SessionSummary[]>(cfg, "/api/sessions", { method: "GET" });
  },

  async fetchSession(cfg: DaemonConnectionConfig, sessionId: string): Promise<SessionDetail> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      if (!bridge.sessionDetail) {
        throw new Error("[BRIDGE_METHOD_PENDING] 桌面窄桥尚未暴露 sessionDetail（待 003 接入）");
      }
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
    if (cfg.mode === "desktop") {
      return requireBridge().createSession(payload.title, {
        model: payload.model,
        workspacePath: payload.workspacePath,
      });
    }
    return requestEnvelope<SessionDetail>(cfg, "/api/sessions", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async forkSession(
    cfg: DaemonConnectionConfig,
    sessionId: string,
    payload: ForkSessionRequest,
  ): Promise<SessionDetail> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      if (!bridge.forkSession) {
        throw new Error("[BRIDGE_METHOD_PENDING] 桌面窄桥尚未暴露 forkSession（待 003 接入）");
      }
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
        preferredChannelId: payload.preferredChannelId,
        enableReasoning: payload.enableReasoning,
      });
    }
    return requestEnvelope<TurnAcceptedResponse>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/turns`,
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
      if (!bridge.listQueue) return [];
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
    payload: { clientTurnId: string; text: string; sendNow?: boolean },
  ): Promise<QueueEntryView> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      if (!bridge.enqueue) {
        throw new Error("[BRIDGE_METHOD_PENDING] 桌面窄桥尚未暴露 enqueue（待 003 接入）");
      }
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
  ): Promise<QueueEntryView> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      if (!bridge.queueAction) {
        throw new Error("[BRIDGE_METHOD_PENDING] 桌面窄桥尚未暴露 queueAction（待 003 接入）");
      }
      return normalizeQueueItem(await bridge.queueAction(sessionId, entryId, action));
    }
    const item = await requestEnvelope<QueuedInputItem>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(entryId)}/${action}`,
      { method: "POST", body: "{}" },
    );
    return normalizeQueueItem(item);
  },

  async getApproval(cfg: DaemonConnectionConfig, approvalId: string): Promise<ApprovalRequest> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      if (!bridge.getApproval) {
        throw new Error("[BRIDGE_METHOD_PENDING] 桌面窄桥尚未暴露 getApproval（待 003 接入）");
      }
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
  ): Promise<ApprovalDecisionResponse> {
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      if (!bridge.decideApproval) {
        throw new Error("[BRIDGE_METHOD_PENDING] 桌面窄桥尚未暴露 decideApproval（待 003 接入）");
      }
      return bridge.decideApproval(approvalId, approve);
    }
    return requestEnvelope<ApprovalDecisionResponse>(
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
      if (!bridge.gitHistory) {
        throw new Error("[BRIDGE_METHOD_PENDING] 桌面窄桥尚未暴露 gitHistory（待 003 接入）");
      }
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
      if (!bridge.gitCommit) {
        throw new Error("[BRIDGE_METHOD_PENDING] 桌面窄桥尚未暴露 gitCommit（待 003 接入）");
      }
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
    if (cfg.mode === "desktop") {
      const bridge = requireBridge();
      if (bridge.subscribeRunEvents) {
        await new Promise<void>((resolve) => {
          const dispose = bridge.subscribeRunEvents!(runId, (ev) => {
            onEvent(ev);
            if (ev.type === "run_finished") {
              dispose();
              resolve();
            }
          });
          signal.addEventListener(
            "abort",
            () => {
              dispose();
              resolve();
            },
            { once: true },
          );
        });
        return;
      }
      while (!signal.aborted) {
        const rec = await bridge.run(runId);
        if (rec.status !== "running" && rec.status !== "waiting_approval") {
          onEvent({
            sequence: rec.lastEventSequence,
            at: rec.finishedAt ?? new Date().toISOString(),
            type: "run_finished",
            sessionId: rec.sessionId,
            runId: rec.runId,
            messageId: rec.assistantMessageId,
            status: rec.status,
            finishReason: rec.finishReason,
            errorCode: rec.errorCode,
            error: rec.errorMessage,
          });
          return;
        }
        await new Promise((r) => setTimeout(r, 450));
      }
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
            if (rawJson) onEvent(JSON.parse(rawJson) as RuntimeDaemonEvent);
          }
        }
      }
    }
  },
};

export const liveDaemonApi = portaClient;
