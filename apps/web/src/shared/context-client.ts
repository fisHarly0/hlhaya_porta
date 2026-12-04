import type {
  GitContextPreview,
  GitContextTarget,
  PromptTemplateItem,
  RewindExecuteRequest,
  RewindExecuteResponse,
  RewindPreviewResponse,
  WorkspaceFileMatch,
  WorkspaceSymbolMatch,
} from "@hlhaya-porta/contracts";
import {
  requestEnvelope,
  requireBridge,
  type DaemonConnectionConfig,
} from "./daemon-client";

export const contextClient = {
  async searchFiles(
    cfg: DaemonConnectionConfig,
    workspaceId: string,
    query: string,
    limit = 20,
  ): Promise<WorkspaceFileMatch[]> {
    if (cfg.mode === "desktop") {
      return requireBridge().searchWorkspaceFiles(workspaceId, query, limit);
    }
    return requestEnvelope<WorkspaceFileMatch[]>(
      cfg,
      `/api/workspaces/${encodeURIComponent(workspaceId)}/searchFiles`,
      { method: "POST", body: JSON.stringify({ query, limit }) },
    );
  },

  async searchSymbols(
    cfg: DaemonConnectionConfig,
    workspaceId: string,
    query: string,
    limit = 20,
  ): Promise<WorkspaceSymbolMatch[]> {
    if (cfg.mode === "desktop") {
      return requireBridge().searchWorkspaceSymbols(workspaceId, query, limit);
    }
    return requestEnvelope<WorkspaceSymbolMatch[]>(
      cfg,
      `/api/workspaces/${encodeURIComponent(workspaceId)}/searchSymbols`,
      { method: "POST", body: JSON.stringify({ query, limit }) },
    );
  },

  async readGitContext(
    cfg: DaemonConnectionConfig,
    workspaceId: string,
    target: GitContextTarget,
  ): Promise<GitContextPreview> {
    if (cfg.mode === "desktop") {
      return requireBridge().readGitContext(workspaceId, target);
    }
    return requestEnvelope<GitContextPreview>(
      cfg,
      `/api/workspaces/${encodeURIComponent(workspaceId)}/gitContext`,
      { method: "POST", body: JSON.stringify({ target }) },
    );
  },

  async templates(cfg: DaemonConnectionConfig): Promise<PromptTemplateItem[]> {
    if (cfg.mode === "desktop") {
      return requireBridge().promptTemplates();
    }
    return requestEnvelope<PromptTemplateItem[]>(cfg, "/api/templates", { method: "GET" });
  },

  async saveTemplates(
    cfg: DaemonConnectionConfig,
    items: PromptTemplateItem[],
  ): Promise<PromptTemplateItem[]> {
    if (cfg.mode === "desktop") {
      return requireBridge().savePromptTemplates(items);
    }
    return requestEnvelope<PromptTemplateItem[]>(cfg, "/api/templates", {
      method: "POST",
      body: JSON.stringify({ items }),
    });
  },

  async previewRewind(
    cfg: DaemonConnectionConfig,
    sessionId: string,
    fromMessageId: string,
  ): Promise<RewindPreviewResponse> {
    if (cfg.mode === "desktop") {
      return requireBridge().previewRewind(sessionId, fromMessageId);
    }
    const q = new URLSearchParams({ fromMessageId });
    return requestEnvelope<RewindPreviewResponse>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/rewind?${q.toString()}`,
      { method: "GET" },
    );
  },

  async executeRewind(
    cfg: DaemonConnectionConfig,
    sessionId: string,
    payload: RewindExecuteRequest,
  ): Promise<RewindExecuteResponse> {
    if (cfg.mode === "desktop") {
      return requireBridge().executeRewind(sessionId, payload);
    }
    return requestEnvelope<RewindExecuteResponse>(
      cfg,
      `/api/sessions/${encodeURIComponent(sessionId)}/rewind`,
      { method: "POST", body: JSON.stringify(payload) },
    );
  },
};
