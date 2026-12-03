import type { NativeCatalog, NativeTask, NativeTaskAction, NativeTaskSpec } from "./collaboration.js";
import type { CollaborationOverviewRow, OverviewQuery, TeamSpec, TeamCard, TeamAction } from "./team.js";
import type { WorkspaceFileBridge, WorkspaceSelection } from "./workspace-files.js";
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
} from "./index.js";

export type QueueEntryView = QueuedInputItem;

export type QueueOperation = "resume" | "send-now" | "remove";

export interface DesktopHostStatus {
  health: HealthStatusPayload;
  refs: string[];
  trustedRoots: string[];
}

export type RuntimeDaemonEvent = DaemonEvent;
export interface SubscriptionStatus {
  onOpen?(sequence: number): void;
  onClose?(error?: string): void;
}

export interface PortaDesktopBridge extends WorkspaceFileBridge {
  collaborationOverview(query?: OverviewQuery): Promise<CollaborationOverviewRow[]>;
  teamCreate(spec: TeamSpec): Promise<TeamCard>;
  teamDetail(id: string): Promise<TeamCard>;
  teamAction(id: string, action: TeamAction): Promise<TeamCard>;
  teamDelivery(id: string, runId: string, sha?: string): Promise<GitCommitDetail>;
  collaborationCatalog(sessionId: string): Promise<NativeCatalog>;
  collaborationCreate(spec: NativeTaskSpec): Promise<NativeTask>;
  collaborationList(sessionId: string): Promise<NativeTask[]>;
  collaborationTask(id: string): Promise<NativeTask>;
  collaborationAction(id: string, action: NativeTaskAction): Promise<NativeTask>;
  pickWorkspace(): Promise<{ path: string } | null>;
  status(): Promise<DesktopHostStatus>;
  saveCredential(ref: string, value: string): Promise<void>;
  createSession(title: string, options?: { model?: string; workspacePath?: string }): Promise<SessionSummary>;
  turn(
    sessionId: string,
    text: string,
    clientTurnId: string,
    options?: { model?: string; preferredChannelId?: string; enableReasoning?: boolean; selections?: WorkspaceSelection[] },
  ): Promise<TurnAcceptedResponse>;
  run(id: string): Promise<RunRecord>;
  cancel(id: string): Promise<RunRecord>;

  sessions(): Promise<SessionSummary[]>;
  sessionTree(): Promise<ConversationTreeNode[]>;
  sessionDetail(id: string): Promise<SessionDetail>;
  forkSession(sessionId: string, payload: ForkSessionRequest): Promise<SessionDetail>;
  listQueue(sessionId: string): Promise<QueueEntryView[]>;
  enqueue(
    sessionId: string,
    payload: { clientTurnId: string; text: string; sendNow?: boolean },
  ): Promise<QueueEntryView>;
  queueAction(sessionId: string, entryId: string, action: QueueOperation): Promise<QueueEntryView>;
  getApproval(approvalId: string): Promise<ApprovalRequest>;
  decideApproval(approvalId: string, approve: boolean): Promise<ApprovalRequest>;
  gitHistory(sessionId: string, options?: { limit?: number; cursor?: string }): Promise<GitGraphSnapshot>;
  gitCommit(sessionId: string, sha: string): Promise<GitCommitDetail>;
  subscribeRunEvents(
    runId: string,
    onEvent: (ev: RuntimeDaemonEvent) => void,
    status?: SubscriptionStatus,
  ): () => void;
}
