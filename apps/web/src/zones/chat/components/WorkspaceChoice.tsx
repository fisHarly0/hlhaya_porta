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
      <label htmlFor="new-session-workspace">新会话工作区</label>
      {conn.mode === "desktop" ? (
        <>
          <select
            id="new-session-workspace"
            aria-label="新会话工作区"
            className="ui-select"
            value={value}
            disabled={pending}
            onChange={(e) => onSelect(e.target.value)}
          >
            <option value="">仅聊天</option>
            {roots.map((root) => (
              <option key={root}>{root}</option>
            ))}
          </select>
          <Button size="sm" disabled={pending} onClick={pick}>
            选择并授权文件夹
          </Button>
        </>
      ) : (
        <input
          id="new-session-workspace"
          aria-label="新会话工作区"
          className="ui-input"
          value={value}
          onChange={(e) => onSelect(e.target.value)}
        />
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
