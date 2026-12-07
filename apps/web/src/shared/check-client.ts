import type {
  CheckFailureHandoff,
  CheckProfileSummary,
  CheckRunSnapshot,
  CheckTerminalEvent,
  RegisterCheckProfileInput,
  StartTerminalCommandInput,
  WorkspaceChecksState,
  WriteCheckStdinInput,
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

  async startTerminal(
    cfg: DaemonConnectionConfig,
    workspaceId: string,
    input: StartTerminalCommandInput,
  ): Promise<CheckRunSnapshot> {
    if (cfg.mode === "desktop") {
      return requireBridge().startWorkspaceTerminal(workspaceId, input);
    }
    return requestEnvelope<CheckRunSnapshot>(
      cfg,
      `/api/workspaces/${encodeURIComponent(workspaceId)}/checks/terminal`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  async writeStdin(
    cfg: DaemonConnectionConfig,
    workspaceId: string,
    runId: string,
    input: WriteCheckStdinInput,
  ): Promise<CheckRunSnapshot> {
    if (cfg.mode === "desktop") {
      return requireBridge().writeWorkspaceCheckStdin(workspaceId, runId, input);
    }
    return requestEnvelope<CheckRunSnapshot>(
      cfg,
      `/api/workspaces/${encodeURIComponent(workspaceId)}/checks/runs/${encodeURIComponent(runId)}/stdin`,
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  subscribeRun(
    cfg: DaemonConnectionConfig,
    workspaceId: string,
    runId: string,
    onEvent: (ev: CheckTerminalEvent) => void,
    onClose?: (error?: string) => void,
  ): () => void {
    if (cfg.mode === "desktop") {
      return requireBridge().subscribeCheckRunEvents(workspaceId, runId, onEvent, onClose);
    }
    const ctrl = new AbortController();
    const headers: Record<string, string> = { Accept: "text/event-stream" };
    if (cfg.bootToken.trim()) {
      headers["X-Porta-Token"] = cfg.bootToken.trim();
    }
    const base = cfg.baseUrl.replace(/\/$/, "");
    const url = `${base}/api/workspaces/${encodeURIComponent(workspaceId)}/checks/runs/${encodeURIComponent(runId)}/events`;
    void (async () => {
      try {
        const res = await fetch(url, { headers, signal: ctrl.signal });
        if (!res.ok || !res.body) {
          throw new Error(`HTTP_${res.status}`);
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!ctrl.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
          let idx: number;
          while ((idx = buffer.indexOf("\n\n")) !== -1) {
            const rawFrame = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            const dataLines = rawFrame
              .split("\n")
              .filter((ln) => ln.startsWith("data:"))
              .map((ln) => ln.slice(5).trimStart());
            if (dataLines.length > 0) {
              const ev = JSON.parse(dataLines.join("\n")) as CheckTerminalEvent;
              onEvent(ev);
            }
          }
        }
        onClose?.();
      } catch {
        if (!ctrl.signal.aborted) onClose?.("SSE_DISCONNECTED");
      }
    })();
    return () => ctrl.abort();
  },
};
