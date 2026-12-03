import type {
  ApiEnvelope,
  ConversationTreeNode,
  CreateTurnRequest,
  DaemonEvent,
  ForkSessionRequest,
  HealthStatusPayload,
  RunRecord,
  SessionDetail,
  TurnAcceptedResponse,
} from "@hlhaya-porta/contracts";

export interface DaemonConnectionConfig {
  mode: "mock" | "live";
  baseUrl: string;
  bootToken: string;
}

const CONN_STORAGE_KEY = "hlhaya_porta.daemon_conn.v1";

export function loadConnectionConfig(): DaemonConnectionConfig {
  try {
    const raw = localStorage.getItem(CONN_STORAGE_KEY);
    if (!raw) return { mode: "mock", baseUrl: "http://127.0.0.1:18790", bootToken: "" };
    const parsed = JSON.parse(raw) as Partial<DaemonConnectionConfig>;
    return {
      mode: parsed.mode === "live" ? "live" : "mock",
      baseUrl: parsed.baseUrl || "http://127.0.0.1:18790",
      bootToken: parsed.bootToken || "",
    };
  } catch {
    return { mode: "mock", baseUrl: "http://127.0.0.1:18790", bootToken: "" };
  }
}

export function saveConnectionConfig(cfg: DaemonConnectionConfig): void {
  try {
    localStorage.setItem(CONN_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // 忽略受限存储环境
  }
}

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

/**
 * 真实 Core Daemon HTTP + 带鉴权头 fetch SSE 客户端（严格对齐 001 任务单 §4.3）
 * 注意：绝不把 bootToken 拼进 URL Query，SSE 统一走 fetch ReadableStream 解析。
 */
export const liveDaemonApi = {
  probeHealth: (cfg: DaemonConnectionConfig) =>
    requestEnvelope<HealthStatusPayload>(cfg, "/health", { method: "GET" }),

  fetchTree: (cfg: DaemonConnectionConfig) =>
    requestEnvelope<ConversationTreeNode[]>(cfg, "/api/sessions/tree", { method: "GET" }),

  fetchSession: (cfg: DaemonConnectionConfig, sessionId: string) =>
    requestEnvelope<SessionDetail>(cfg, `/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: "GET",
    }),

  createTurn: (cfg: DaemonConnectionConfig, sessionId: string, payload: CreateTurnRequest) =>
    requestEnvelope<TurnAcceptedResponse>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/turns`,
      { method: "POST", body: JSON.stringify(payload) },
    ),

  forkSession: (cfg: DaemonConnectionConfig, sessionId: string, payload: ForkSessionRequest) =>
    requestEnvelope<SessionDetail>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/fork`,
      { method: "POST", body: JSON.stringify(payload) },
    ),

  getRun: (cfg: DaemonConnectionConfig, runId: string) =>
    requestEnvelope<RunRecord>(cfg, `/api/runs/${encodeURIComponent(runId)}`, { method: "GET" }),

  cancelRun: (cfg: DaemonConnectionConfig, runId: string) =>
    requestEnvelope<RunRecord>(cfg, `/api/runs/${encodeURIComponent(runId)}/cancel`, {
      method: "POST",
      body: "{}",
    }),

  async subscribeRunEvents(
    cfg: DaemonConnectionConfig,
    runId: string,
    onEvent: (ev: DaemonEvent) => void,
    signal: AbortSignal,
  ): Promise<void> {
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
            if (rawJson) {
              onEvent(JSON.parse(rawJson) as DaemonEvent);
            }
          }
        }
      }
    }
  },
};
