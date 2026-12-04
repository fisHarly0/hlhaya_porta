import type {
  BranchCompareView,
  CompactSessionRequest,
  CompactionRecord,
  SessionLifecycleCommand,
  SessionSearchHit,
  SessionSummary,
} from "@hlhaya-porta/contracts";
import {
  requestEnvelope,
  requireBridge,
  type DaemonConnectionConfig,
} from "./daemon-client";

export const sessionProClient = {
  async lifecycle(
    cfg: DaemonConnectionConfig,
    sessionId: string,
    cmd: SessionLifecycleCommand,
  ): Promise<{ deleted?: boolean; session?: SessionSummary }> {
    if (cfg.mode === "desktop") {
      return requireBridge().sessionAction(sessionId, cmd);
    }
    return requestEnvelope<{ deleted?: boolean; session?: SessionSummary }>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/lifecycle`,
      { method: "POST", body: JSON.stringify(cmd) },
    );
  },

  async listTrash(cfg: DaemonConnectionConfig): Promise<SessionSummary[]> {
    if (cfg.mode === "desktop") {
      return requireBridge().trashedSessions();
    }
    return requestEnvelope<SessionSummary[]>(cfg, "/api/sessions/trash", { method: "GET" });
  },

  async search(
    cfg: DaemonConnectionConfig,
    query: string,
    limit = 30,
  ): Promise<SessionSearchHit[]> {
    if (cfg.mode === "desktop") {
      return requireBridge().searchSessions(query, limit);
    }
    const q = new URLSearchParams({ query, limit: String(limit) });
    return requestEnvelope<SessionSearchHit[]>(cfg, `/api/sessions/search?${q.toString()}`, {
      method: "GET",
    });
  },

  async compact(
    cfg: DaemonConnectionConfig,
    sessionId: string,
    req: CompactSessionRequest = {},
  ): Promise<CompactionRecord> {
    if (cfg.mode === "desktop") {
      return requireBridge().compactSession(sessionId, req);
    }
    return requestEnvelope<CompactionRecord>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/compact`,
      { method: "POST", body: JSON.stringify(req) },
    );
  },

  async compare(
    cfg: DaemonConnectionConfig,
    leftId: string,
    rightId: string,
  ): Promise<BranchCompareView> {
    if (cfg.mode === "desktop") {
      return requireBridge().compareBranches(leftId, rightId);
    }
    const q = new URLSearchParams({ left: leftId, right: rightId });
    return requestEnvelope<BranchCompareView>(cfg, `/api/sessions/compare?${q.toString()}`, {
      method: "GET",
    });
  },
};
