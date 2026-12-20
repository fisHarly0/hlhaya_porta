import type {
  CreateHiveRoomInput,
  CreateHiveTaskInput,
  HiveRoom,
  RunHiveRoundInput,
  UpdateHiveTaskInput,
} from "@hlhaya-porta/contracts";
import type { DaemonConnectionConfig } from "./daemon-client";

interface Envelope<T> {
  ok: boolean;
  data?: T;
  error?: { code: string; message?: string };
}

async function httpJson<T>(
  conn: DaemonConnectionConfig,
  path: string,
  method: "GET" | "POST" | "PATCH" | "DELETE" = "GET",
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {};
  if (conn.bootToken) headers.Authorization = `Bearer ${conn.bootToken}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${conn.baseUrl.replace(/\/$/, "")}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const parsed = (await res.json()) as Envelope<T>;
  if (!res.ok || !parsed.ok || parsed.data === undefined) {
    throw new Error(parsed.error?.code ?? `HTTP_${res.status}`);
  }
  return parsed.data;
}

export function hiveClient(conn: DaemonConnectionConfig) {
  const desktop = conn.mode === "desktop" ? window.porta : undefined;
  return {
    list: (): Promise<HiveRoom[]> =>
      desktop ? desktop.hiveList() : httpJson<HiveRoom[]>(conn, "/api/hive/rooms"),
    create: (input: CreateHiveRoomInput): Promise<HiveRoom> =>
      desktop ? desktop.hiveCreate(input) : httpJson<HiveRoom>(conn, "/api/hive/rooms", "POST", input),
    get: (roomId: string): Promise<HiveRoom> =>
      desktop ? desktop.hiveGet(roomId) : httpJson<HiveRoom>(conn, `/api/hive/rooms/${roomId}`),
    remove: (roomId: string): Promise<{ deleted: true }> =>
      desktop
        ? desktop.hiveDelete(roomId)
        : httpJson<{ deleted: true }>(conn, `/api/hive/rooms/${roomId}`, "DELETE"),
    runRound: (roomId: string, input: RunHiveRoundInput): Promise<HiveRoom> =>
      desktop
        ? desktop.hiveRunRound(roomId, input)
        : httpJson<HiveRoom>(conn, `/api/hive/rooms/${roomId}/rounds`, "POST", input),
    cancelRound: (roomId: string): Promise<HiveRoom> =>
      desktop
        ? desktop.hiveCancelRound(roomId)
        : httpJson<HiveRoom>(conn, `/api/hive/rooms/${roomId}/cancel`, "POST", {}),
    createTask: (roomId: string, input: CreateHiveTaskInput): Promise<HiveRoom> =>
      desktop
        ? desktop.hiveCreateTask(roomId, input)
        : httpJson<HiveRoom>(conn, `/api/hive/rooms/${roomId}/tasks`, "POST", input),
    updateTask: (roomId: string, taskId: string, input: UpdateHiveTaskInput): Promise<HiveRoom> =>
      desktop
        ? desktop.hiveUpdateTask(roomId, taskId, input)
        : httpJson<HiveRoom>(conn, `/api/hive/rooms/${roomId}/tasks/${taskId}`, "PATCH", input),
    executeTask: (roomId: string, taskId: string): Promise<HiveRoom> =>
      desktop
        ? desktop.hiveExecuteTask(roomId, taskId)
        : httpJson<HiveRoom>(conn, `/api/hive/rooms/${roomId}/tasks/${taskId}/execute`, "POST", {}),
  };
}
