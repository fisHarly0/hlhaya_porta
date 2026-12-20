/**
 * Phase 3 · Porta Hex Hive（MIT 洁净室多 Agent 六角蜂巢协同契约）
 * 原创设计，基于 Porta 自有 RelayGateway / Store / RemoteBridge 基座构建。
 */

export type HiveMode = "council" | "taskboard";

export type HiveSeatRole =
  | "coordinator"
  | "architect"
  | "builder"
  | "reviewer"
  | "researcher"
  | "synthesizer";

export type HiveSeatStatus = "idle" | "thinking" | "working" | "done" | "error";

export interface HiveSeat {
  id: string;
  name: string;
  role: HiveSeatRole;
  model: string;
  channelId?: string;
  persona: string;
  status: HiveSeatStatus;
  lastSummary?: string;
  ttftMs?: number;
  costUsd?: number;
  updatedAt: string;
}

export type HiveMessageKind =
  | "user"
  | "seat_thought"
  | "synthesis"
  | "task_update"
  | "system";

export interface HiveMessage {
  id: string;
  roomId: string;
  roundId?: string;
  seatId?: string;
  seatName: string;
  seatRole?: HiveSeatRole;
  kind: HiveMessageKind;
  content: string;
  model?: string;
  ttftMs?: number;
  costUsd?: number;
  createdAt: string;
}

export type HiveTaskStatus = "todo" | "claimed" | "running" | "done" | "blocked";

export interface HiveTask {
  id: string;
  roomId: string;
  title: string;
  detail: string;
  status: HiveTaskStatus;
  assigneeSeatId?: string;
  outputSummary?: string;
  createdAt: string;
  updatedAt: string;
}

export interface HiveRoom {
  id: string;
  sessionId?: string;
  title: string;
  mode: HiveMode;
  seats: HiveSeat[];
  messages: HiveMessage[];
  tasks: HiveTask[];
  activeRoundId?: string;
  status: "idle" | "running";
  createdAt: string;
  updatedAt: string;
}

export interface CreateHiveSeatInput {
  name: string;
  role: HiveSeatRole;
  model: string;
  channelId?: string;
  persona?: string;
}

export interface CreateHiveRoomInput {
  title: string;
  mode: HiveMode;
  sessionId?: string;
  seats: CreateHiveSeatInput[];
}

export interface RunHiveRoundInput {
  prompt: string;
  seatIds?: string[];
  synthesizerSeatId?: string;
}

export interface CreateHiveTaskInput {
  title: string;
  detail?: string;
  assigneeSeatId?: string;
}

export interface UpdateHiveTaskInput {
  status?: HiveTaskStatus;
  assigneeSeatId?: string | null;
  outputSummary?: string;
}
