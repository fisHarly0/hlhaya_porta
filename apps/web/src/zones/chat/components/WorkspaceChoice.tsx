import { useState } from "react";
import { portaClient, type DaemonConnectionConfig } from "../../../shared/daemon-client";
import { Button } from "../../../ui";

interface Props {
  conn: DaemonConnectionConfig;
  roots: string[];
  value: string;
  onSelect: (path: string) => void;
  onRootsChange: (roots: string[]) => void;
}

function shortFolderName(raw: string): string {
  const parts = raw.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts.length >= 2 ? `${parts.at(-2)}/${parts.at(-1)}` : raw;
}

export function WorkspaceChoice({ conn, roots, value, onSelect, onRootsChange }: Props) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function pick() {
    setPending(true);
    setError("");
    try {
      const chosen = await portaClient.pickWorkspace(conn);
      if (!chosen) return;
      const { trustedRoots } = await portaClient.probeStatus(conn);
      onRootsChange(trustedRoots);
      if (!trustedRoots.includes(chosen.path)) throw new Error("宿主未确认该目录的授权");
      onSelect(chosen.path);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "工作区授权失败");
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="chat-workspace-choice">
      {conn.mode === "desktop" ? (
        <div className="chat-ws-row">
          <select
            id="new-session-workspace"
            aria-label="新会话工作区"
            className="ui-select chat-ws-select"
            value={value}
            title={value || "仅纯对话（不挂载本地目录）"}
            disabled={pending}
            onChange={(e) => onSelect(e.target.value)}
          >
            <option value="">纯对话（无目录）</option>
            {roots.map((root) => (
              <option key={root} value={root}>
                {shortFolderName(root)}
              </option>
            ))}
          </select>
          <Button size="sm" variant="quiet" disabled={pending} title="添加并授权本地项目文件夹" onClick={pick}>
            选择并授权文件夹
          </Button>
        </div>
      ) : (
        <input
          id="new-session-workspace"
          aria-label="新会话工作区"
          placeholder="可选工作区路径…"
          className="ui-input"
          value={value}
          onChange={(e) => onSelect(e.target.value)}
        />
      )}
      {error && <p role="alert" className="chat-ws-err">{error}</p>}
    </div>
  );
}
