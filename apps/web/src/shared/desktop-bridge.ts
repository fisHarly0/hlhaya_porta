import type {
  ApprovalRequest,
  ConversationTreeNode,
  DaemonEvent,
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

export type DaemonTransportMode = "mock" | "live" | "desktop";

export interface DaemonConnectionConfig {
  mode: DaemonTransportMode;
  baseUrl: string;
  bootToken: string;
}

export interface QueueEntryView extends QueuedInputItem {
  held: boolean;
  state: "queued" | "consumed" | "deleted";
  runId?: string;
}

export type QueueOperation = "resume" | "send-now" | "remove";

export interface ApprovalDecisionResponse {
  changed: boolean;
  approval: ApprovalRequest;
}

export interface DesktopHostStatus {
  health: HealthStatusPayload;
  refs: string[];
}

export type RuntimeDaemonEvent =
  | DaemonEvent
  | {
      sequence: number;
      at: string;
      type: "model_step_started";
      sessionId: string;
      runId: string;
      messageId: string;
      step: number;
    };

/**
 * Electron preload 窄 IPC 桥契约（window.porta）：
 * - 前 6 项为 002 C 已落地方法（status / saveCredential / createSession / turn / run / cancel）；
 * - 其余方法供 003 桌面全量联调扩展；渲染进程永远无法读取 bootToken 或 DPAPI 明文。
 */
export interface PortaDesktopBridge {
  status(): Promise<DesktopHostStatus>;
  saveCredential(ref: string, value: string): Promise<void>;
  createSession(
    title: string,
    options?: { model?: string; workspacePath?: string },
  ): Promise<SessionDetail>;
  turn(
    sessionId: string,
    text: string,
    clientTurnId: string,
    options?: { model?: string; preferredChannelId?: string; enableReasoning?: boolean },
  ): Promise<TurnAcceptedResponse>;
  run(id: string): Promise<RunRecord>;
  cancel(id: string): Promise<RunRecord>;

  sessions?(): Promise<SessionSummary[]>;
  sessionTree?(): Promise<ConversationTreeNode[]>;
  sessionDetail?(id: string): Promise<SessionDetail>;
  forkSession?(sessionId: string, payload: ForkSessionRequest): Promise<SessionDetail>;
  listQueue?(sessionId: string): Promise<QueueEntryView[]>;
  enqueue?(
    sessionId: string,
    payload: { clientTurnId: string; text: string; sendNow?: boolean },
  ): Promise<QueueEntryView>;
  queueAction?(
    sessionId: string,
    entryId: string,
    action: QueueOperation,
  ): Promise<QueueEntryView>;
  getApproval?(approvalId: string): Promise<ApprovalRequest>;
  decideApproval?(approvalId: string, approve: boolean): Promise<ApprovalDecisionResponse>;
  gitHistory?(
    sessionId: string,
    options?: { limit?: number; cursor?: string },
  ): Promise<GitGraphSnapshot>;
  gitCommit?(sessionId: string, sha: string): Promise<GitCommitDetail>;
  subscribeRunEvents?(
    runId: string,
    onEvent: (ev: RuntimeDaemonEvent) => void,
  ): () => void;
}

declare global {
  interface Window {
    porta?: PortaDesktopBridge;
  }
}

export function hasDesktopBridge(): boolean {
  return typeof window !== "undefined" && Boolean(window.porta);
}

export function normalizeQueueItem(item: QueuedInputItem): QueueEntryView {
  const ext = item as Partial<QueueEntryView> & QueuedInputItem;
  return {
    ...item,
    held: Boolean(ext.held),
    state: ext.state ?? "queued",
    runId: ext.runId,
  };
}

const CONN_STORAGE_KEY = "hlhaya_porta.daemon_conn.v1";

export function loadConnectionConfig(): DaemonConnectionConfig {
  const desktopDefault: DaemonTransportMode = hasDesktopBridge() ? "desktop" : "mock";
  try {
    const raw = localStorage.getItem(CONN_STORAGE_KEY);
    if (!raw) {
      return { mode: desktopDefault, baseUrl: "http://127.0.0.1:18790", bootToken: "" };
    }
    const parsed = JSON.parse(raw) as Partial<DaemonConnectionConfig>;
    let mode: DaemonTransportMode = desktopDefault;
    if (parsed.mode === "desktop" && hasDesktopBridge()) mode = "desktop";
    else if (parsed.mode === "live") mode = "live";
    else if (parsed.mode === "mock") mode = hasDesktopBridge() ? "desktop" : "mock";
    return {
      mode,
      baseUrl: parsed.baseUrl || "http://127.0.0.1:18790",
      bootToken: parsed.bootToken || "",
    };
  } catch {
    return { mode: desktopDefault, baseUrl: "http://127.0.0.1:18790", bootToken: "" };
  }
}

export function saveConnectionConfig(cfg: DaemonConnectionConfig): void {
  try {
    localStorage.setItem(CONN_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // 忽略受限存储环境
  }
}
