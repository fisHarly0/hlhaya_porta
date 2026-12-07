import { useState, type KeyboardEvent } from "react";
import { Button, Icon, Tag } from "../../ui";

interface TerminalInputBarProps {
  workspaceReady: boolean;
  busy: boolean;
  isRunning: boolean;
  stdinOpen: boolean;
  pendingRiskConfirm: { command: string; cwd: string; reason: string } | null;
  onRunCommand: (command: string, cwd: string, confirmedHighRisk?: boolean) => Promise<void>;
  onDismissRisk: () => void;
  onSendStdin: (input: string) => Promise<void>;
  onSendEof: () => Promise<void>;
  onCancelRun: () => Promise<void>;
}

export function TerminalInputBar({
  workspaceReady,
  busy,
  isRunning,
  stdinOpen,
  pendingRiskConfirm,
  onRunCommand,
  onDismissRisk,
  onSendStdin,
  onSendEof,
  onCancelRun,
}: TerminalInputBarProps) {
  const [command, setCommand] = useState("");
  const [cwd, setCwd] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [stdinLine, setStdinLine] = useState("");

  const submitCommand = async () => {
    const trimmed = command.trim();
    if (!trimmed || !workspaceReady || busy) return;
    setHistory((prev) => [trimmed, ...prev.filter((item) => item !== trimmed)].slice(0, 30));
    setHistIdx(-1);
    setCommand("");
    await onRunCommand(trimmed, cwd.trim());
  };

  const handleCommandKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void submitCommand();
      return;
    }
    if (e.key === "ArrowUp" && history.length > 0) {
      e.preventDefault();
      const next = Math.min(history.length - 1, histIdx + 1);
      setHistIdx(next);
      setCommand(history[next] ?? "");
      return;
    }
    if (e.key === "ArrowDown" && histIdx >= 0) {
      e.preventDefault();
      const next = histIdx - 1;
      setHistIdx(next);
      setCommand(next >= 0 ? (history[next] ?? "") : "");
    }
  };

  const submitStdin = async () => {
    if (!isRunning || !stdinOpen || busy) return;
    const payload = stdinLine;
    setStdinLine("");
    await onSendStdin(payload + "\n");
  };

  return (
    <div className="wd-terminal-bars">
      <div className="wd-terminal-cmd-row">
        <input
          type="text"
          aria-label="运行受控工作区命令"
          className="ui-input mono wd-terminal-cmd-input"
          placeholder="输入工作区临时命令（Enter 运行，上下键切换历史）"
          value={command}
          disabled={!workspaceReady || busy}
          onChange={(e) => setCommand(e.target.value)}
          onKeyDown={handleCommandKeyDown}
        />
        <input
          type="text"
          aria-label="工作区相对目录"
          className="ui-input mono wd-terminal-cwd-input"
          placeholder="子目录(可选)"
          value={cwd}
          disabled={!workspaceReady || busy}
          onChange={(e) => setCwd(e.target.value)}
        />
        <Button
          size="sm"
          disabled={!workspaceReady || !command.trim() || busy}
          onClick={() => void submitCommand()}
        >
          <Icon name="terminal" size={12} />
          运行命令
        </Button>
      </div>

      {pendingRiskConfirm && (
        <div className="wd-terminal-risk-banner" role="alert" data-terminal-high-risk>
          <div className="wd-terminal-risk-text">
            <Tag tone="danger">高危命令确认</Tag>
            <code className="mono">{pendingRiskConfirm.command}</code>
            <span>{pendingRiskConfirm.reason}</span>
          </div>
          <div className="wd-terminal-risk-actions">
            <Button
              size="sm"
              variant="danger"
              disabled={busy}
              onClick={() =>
                void onRunCommand(pendingRiskConfirm.command, pendingRiskConfirm.cwd, true)
              }
            >
              确认执行高危命令
            </Button>
            <Button size="sm" variant="quiet" onClick={onDismissRisk}>
              取消
            </Button>
          </div>
        </div>
      )}

      {isRunning && stdinOpen && (
        <div className="wd-terminal-stdin-row">
          <input
            type="text"
            aria-label="向运行中进程发送标准输入"
            className="ui-input mono wd-terminal-stdin-input"
            placeholder="输入标准输入行并回车发送（Ctrl+C 可点右侧中止）"
            value={stdinLine}
            disabled={busy}
            onChange={(e) => setStdinLine(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submitStdin();
              }
            }}
          />
          <Button size="sm" variant="primary" disabled={busy} onClick={() => void submitStdin()}>
            发送输入
          </Button>
          <Button size="sm" variant="quiet" disabled={busy} onClick={() => void onSendEof()}>
            发送 EOF
          </Button>
          <Button size="sm" variant="danger" disabled={busy} onClick={() => void onCancelRun()}>
            中止进程
          </Button>
        </div>
      )}
    </div>
  );
}
