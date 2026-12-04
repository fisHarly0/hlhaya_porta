import type {
  CheckFailureHandoff,
  CheckProfileSummary,
  CheckRunSnapshot,
  RegisterCheckProfileInput,
  WorkspaceChecksState,
} from "@hlhaya-porta/contracts";
import {
  requestEnvelope,
  requireBridge,
  type DaemonConnectionConfig,
} from "./daemon-client";

export const checkClient = {
  async state(
    cfg: DaemonConnectionConfig,
    workspaceId: string,
  ): Promise<WorkspaceChecksState> {
    if (cfg.mode === "desktop") {
      return requireBridge().workspaceChecks(workspaceId);
    }
    return requestEnvelope<WorkspaceChecksState>(
      cfg,
      `/api/workspaces/${encodeURIComponent(workspaceId)}/checks`,
      { method: "GET" },
    );
  },

  async saveProfile(
    cfg: DaemonConnectionConfig,
    workspaceId: string,
    input: RegisterCheckProfileInput,
  ): Promise<CheckProfileSummary[]> {
    if (cfg.mode === "desktop") {
      return requireBridge().saveWorkspaceCheckProfile(workspaceId, input);
    }
    return requestEnvelope<CheckProfileSummary[]>(
      cfg,
      `/api/workspaces/${encodeURIComponent(workspaceId)}/checks/profiles`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  async deleteProfile(
    cfg: DaemonConnectionConfig,
    workspaceId: string,
    profileId: string,
  ): Promise<CheckProfileSummary[]> {
    if (cfg.mode === "desktop") {
      return requireBridge().deleteWorkspaceCheckProfile(workspaceId, profileId);
    }
    return requestEnvelope<CheckProfileSummary[]>(
      cfg,
      `/api/workspaces/${encodeURIComponent(workspaceId)}/checks/profiles/${encodeURIComponent(profileId)}/delete`,
      { method: "POST", body: JSON.stringify({}) },
    );
  },

  async startRun(
    cfg: DaemonConnectionConfig,
    workspaceId: string,
    profileId: string,
  ): Promise<CheckRunSnapshot> {
    if (cfg.mode === "desktop") {
      return requireBridge().startWorkspaceCheck(workspaceId, profileId);
    }
    return requestEnvelope<CheckRunSnapshot>(
      cfg,
      `/api/workspaces/${encodeURIComponent(workspaceId)}/checks/run`,
      { method: "POST", body: JSON.stringify({ profileId }) },
    );
  },

  async getRun(
    cfg: DaemonConnectionConfig,
    workspaceId: string,
    runId: string,
  ): Promise<CheckRunSnapshot> {
    if (cfg.mode === "desktop") {
      return requireBridge().getWorkspaceCheckRun(workspaceId, runId);
    }
    return requestEnvelope<CheckRunSnapshot>(
      cfg,
      `/api/workspaces/${encodeURIComponent(workspaceId)}/checks/runs/${encodeURIComponent(runId)}`,
      { method: "GET" },
    );
  },

  async cancelRun(
    cfg: DaemonConnectionConfig,
    workspaceId: string,
    runId: string,
  ): Promise<CheckRunSnapshot> {
    if (cfg.mode === "desktop") {
      return requireBridge().cancelWorkspaceCheckRun(workspaceId, runId);
    }
    return requestEnvelope<CheckRunSnapshot>(
      cfg,
      `/api/workspaces/${encodeURIComponent(workspaceId)}/checks/runs/${encodeURIComponent(runId)}/cancel`,
      { method: "POST", body: JSON.stringify({}) },
    );
  },

  async handoffFailure(
    cfg: DaemonConnectionConfig,
    workspaceId: string,
    runId: string,
  ): Promise<CheckFailureHandoff> {
    if (cfg.mode === "desktop") {
      return requireBridge().handoffWorkspaceCheckFailure(workspaceId, runId);
    }
    return requestEnvelope<CheckFailureHandoff>(
      cfg,
      `/api/workspaces/${encodeURIComponent(workspaceId)}/checks/runs/${encodeURIComponent(runId)}/handoff`,
      { method: "POST", body: JSON.stringify({}) },
    );
  },
};
