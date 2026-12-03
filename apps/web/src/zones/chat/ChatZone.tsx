import type { DaemonConnectionConfig } from "../../shared/daemon-client";
import { dispatchZoneAction } from "../../shared/zone-bus";
import { Button, Icon, InlineNotice, Tag } from "../../ui";
import { MessageStream } from "./components/MessageStream";
import { SessionGraphPane } from "./components/SessionGraphPane";
import { useChatWorkspace } from "./hooks/useChatWorkspace";
import "./chat.css";

interface ChatZoneProps {
  conn: DaemonConnectionConfig;
  initialSessionId?: string;
}

export function ChatZone({ conn, initialSessionId }: ChatZoneProps) {
  const ws = useChatWorkspace(conn, initialSessionId);
  const { current, isRunning } = ws;

  return (
    <div className="zone-chat">
      <SessionGraphPane
        nodes={ws.treeNodes}
        activeSessionId={current.id}
        onSelectSession={ws.setActiveId}
        onCreateRootSession={ws.createRootSession}
      />

      <section className="chat-main">
        <header className="chat-header">
          <div>
            <h2 className="chat-header-title">{current.title}</h2>
            <div className="chat-header-sub mono">
              {current.workspacePath ?? "未绑定工作区"} · 活动 Run: {current.activeRunId ?? "空闲"}
            </div>
          </div>
          <div className="chat-header-actions">
            <Button
              size="sm"
              onClick={() =>
                dispatchZoneAction({
                  type: "open_repo_in_git_vault",
                  repoPath: current.workspacePath ?? "D:\\AAA PROJECT\\hlhaya_porta",
                  focusSha: "d8eb42d",
                })
              }
            >
              <Icon name="git" size={13} />
              查看 Git 存档地图
            </Button>
            <Tag tone={isRunning ? "warn" : "ok"}>{current.runStatus}</Tag>
          </div>
        </header>

        {ws.statusNotice && (
          <InlineNotice onDismiss={() => ws.setStatusNotice("")}>
            {ws.statusNotice}
          </InlineNotice>
        )}

        <MessageStream
          messages={current.messages}
          isRunning={isRunning}
          onForkFromMessage={ws.forkFromMessage}
        />

        <footer className="chat-composer">
          <div className="chat-composer-meta">
            <label htmlFor="porta-chat-input">
              输入指令（关闭页面不停止后台生成，点击停止才取消）
            </label>
            <div className="chat-header-actions">
              <span>模型</span>
              <select
                aria-label="选择请求模型"
                className="ui-select mono"
                value={ws.selectedModel}
                onChange={(e) => ws.setSelectedModel(e.target.value)}
              >
                <option value="gpt-6-astra">gpt-6-astra (Responses)</option>
                <option value="claude-opus-4-6">claude-opus-4-6 (Anthropic)</option>
                <option value="gemini-3.1-pro">gemini-3.1-pro (Gemini Native)</option>
                <option value="deepseek-r1">deepseek-r1 (&lt;think&gt; 拆包)</option>
              </select>
            </div>
          </div>

          <div className="chat-composer-row">
            <textarea
              id="porta-chat-input"
              className="ui-textarea chat-composer-input"
              rows={2}
              placeholder="输入任务指令（Ctrl+Enter 发送）…"
              value={ws.input}
              onChange={(e) => ws.setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  ws.sendTurn();
                }
              }}
            />
            {isRunning ? (
              <Button variant="danger" onClick={ws.stopExplicit}>
                <Icon name="stop" size={13} />
                停止生成
              </Button>
            ) : (
              <Button
                variant="primary"
                disabled={!ws.input.trim()}
                onClick={ws.sendTurn}
              >
                <Icon name="send" size={13} />
                发送回合
              </Button>
            )}
          </div>
        </footer>
      </section>
    </div>
  );
}
