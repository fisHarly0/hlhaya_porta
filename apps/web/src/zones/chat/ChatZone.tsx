import { useEffect, useState } from "react";
import type {CollaborationOverviewRow} from "@hlhaya-porta/contracts";
import { SessionArchiveModal } from "../../session-archive";
import {TeamPanel} from "./collaboration/TeamPanel";
import {CollaborationOverview} from "./collaboration/CollaborationOverview";
import { CollaborationCard } from "./collaboration/CollaborationCard";
import { useFilePanel } from "../../shared/file-panel";
import type { DaemonConnectionConfig } from "../../shared/daemon-client";
import { WorkspaceChoice } from "./components/WorkspaceChoice";
import { dispatchZoneAction } from "../../shared/zone-bus";
import { Button, Icon, InlineNotice, Tag } from "../../ui";
import { ApprovalList } from "./components/ApprovalList";
import { MessageStream } from "./components/MessageStream";
import { QueueBar } from "./components/QueueBar";
import { EngineChoice } from "./components/EngineChoice";
import { SessionGraphPane } from "./components/SessionGraphPane";
import { useChatWorkspace } from "./hooks/useChatWorkspace";
import "./chat.css";

interface ChatZoneProps {
  conn: DaemonConnectionConfig;
  roots: string[];
  onRootsChange: (roots: string[]) => void;
  highlightMessage?: string;
  initialSessionId?: string;
  onActiveSessionChange?: (sessionId: string) => void;
}

export function ChatZone({
  conn, roots, onRootsChange,
  initialSessionId, highlightMessage,
  onActiveSessionChange,
}: ChatZoneProps) {
  const ws = useChatWorkspace(conn, initialSessionId, onActiveSessionChange);
  const [collaborationSession, setCollaborationSession] = useState("");
  const [overview,setOverview]=useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [target,setTarget]=useState<{kind:'single'|'team';id?:string}>();
  useEffect(() => {
    const onOpenArchive = () => setArchiveOpen(true);
    window.addEventListener("porta:open-session-archive", onOpenArchive);
    return () => window.removeEventListener("porta:open-session-archive", onOpenArchive);
  }, []);
  function openTask(row:CollaborationOverviewRow) {
    setTarget({kind:row.kind,id:row.id});
    setCollaborationSession(row.sessionId);
    ws.setActiveId(row.sessionId);
    setOverview(false);
  }
  const { current, isRunning, isBusy } = ws;
  const panel = useFilePanel();
  const quotes = panel.quotes[current?.id ?? ""] ?? [];

  return (
    <div className="zone-chat">
      {overview&&<CollaborationOverview conn={conn} open={openTask} close={()=>setOverview(false)}/>}
      <SessionArchiveModal
        open={archiveOpen}
        allowImport={conn.mode === "mock"}
        currentSession={current}
        onClose={() => setArchiveOpen(false)}
        onImportSession={ws.importLocalSession}
      />
      <div className="chat-session-tools">
        {conn.mode!=="mock"&&<Button size="sm" onClick={()=>setOverview(true)}>全局协作任务</Button>}
        {conn.mode==="mock"&&<Button size="sm" onClick={()=>setArchiveOpen(true)}>导入外部日志</Button>}
        <WorkspaceChoice conn={conn} roots={roots} value={ws.workspacePath}
          onSelect={ws.setWorkspacePath} onRootsChange={onRootsChange} />
        <SessionGraphPane
          nodes={ws.treeNodes}
          activeSessionId={current?.id ?? ""}
          onSelectSession={ws.setActiveId}
          onCreateRootSession={ws.createRootSession}
        />
      </div>
      {!current ? <section className="chat-main"><p>{ws.statusNotice || "请选择工作区并新建会话。"}</p></section> : <section className="chat-main">
        <header className="chat-header">
          <div>
            <h2 className="chat-header-title">{current.title}</h2>
            <div className="chat-header-sub mono">
              {current.workspacePath ?? "未绑定工作区"} · 活动 Run: {current.activeRunId ?? "空闲"}
            </div>
          </div>
          <div className="chat-header-actions">
            {conn.mode !== "mock" && <Button size="sm" disabled={!current.workspacePath}
              aria-expanded={collaborationSession === current.id}
              onClick={() => {setTarget(undefined);setCollaborationSession(collaborationSession === current.id ? "" : current.id)}}>协作任务</Button>}
            <Button
              size="sm"
              disabled={!current.workspacePath}
              onClick={() =>
                dispatchZoneAction({
                  type: "open_repo_in_git_vault",
                  repoPath: current.workspacePath!,
                })
              }
            >
              <Icon name="git" size={13} />
              查看 Git 存档地图
            </Button>
            <Button
              size="sm"
              onClick={() => setArchiveOpen(true)}
            >
              <Icon name="file" size={13} />
              导出复盘
            </Button>
            <Tag tone={isBusy ? "warn" : "ok"}>{current.runStatus}</Tag>
          </div>
        </header>
        {collaborationSession === current.id && current.workspacePath && (target?.kind === 'team'
          ? <TeamPanel key={current.id + (target.id??'new')} conn={conn} sessionId={current.id} initialId={target.id}
              single={()=>setTarget({kind:'single'})} close={()=>setCollaborationSession("")}/>
          : <CollaborationCard key={current.id} conn={conn} sessionId={current.id} root={current.workspacePath}
              initialId={target?.id} onTeam={()=>setTarget({kind:'team'})} onClose={() => setCollaborationSession("")}/>)}

        {ws.statusNotice && (
          <InlineNotice onDismiss={() => ws.setStatusNotice("")}>
            {ws.statusNotice}
          </InlineNotice>
        )}

        {ws.submission.pending && (
          <div role="status">
            <span>{ws.submission.pending.sending ? "正在提交" : "等待确认"} · {ws.submission.pending.request.payload.text.slice(0, 80)}</span>
            {!ws.submission.pending.sending && <Button size="sm" onClick={() => ws.submission.submit()}>重试原请求</Button>}
          </div>
        )}
        {ws.submission.canRefresh && <Button size="sm" onClick={ws.submission.refresh}>重新读取会话</Button>}

        <MessageStream
          messages={current.messages} root={current.workspacePath} highlightMessage={highlightMessage}
          onLocation={conn.mode !== "mock" && current.workspacePath ? (path,line) => panel.show(current.workspacePath,path,line) : undefined}
          isRunning={isRunning}
          onForkFromMessage={ws.forkFromMessage}
        />

        <ApprovalList
          approvals={current.pendingApprovals} root={current.workspacePath}
          decidingId={ws.decidingApprovalId}
          onDecide={ws.decideApproval}
        />

        <QueueBar items={ws.queueItems} onAction={ws.handleQueueAction} codex={ws.engineChoice.codex && isBusy} />

        <footer className="chat-composer">
          {conn.mode !== "mock" && <EngineChoice model={ws.engineChoice} busy={isBusy || !!ws.submission.pending} />}
          <div className="chat-composer-meta">
            <label htmlFor="porta-chat-input">
              {isBusy
                ? ws.engineChoice.codex ? "实时引导只作用于当前 Codex 回合。引擎明确报告没有活动回合时转入下一轮。回执不明时挂起，等待手动处理。" : "当前会话执行中：输入新消息可加入队列或标记下步立即插话 (Send Now)"
                : "输入指令（关闭页面不停止后台生成，点击停止才取消）"}
            </label>
            <div className="chat-header-actions">
              {!ws.engineChoice.codex && <><span>模型</span>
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
              </select></>}
            </div>
          </div>

          {quotes.length > 0 && <div className="wd-row-actions" aria-label="发送选区">
            {quotes.map((q,i) => <span key={i} data-selection={q.relativePath} title={q.sha256}>
              {q.relativePath}:L{q.startLine}–L{q.endLine} · {q.sha256.slice(0,12)}
              <Button size="sm" aria-label="移除引用" onClick={() => panel.setQuotes(all =>
                ({...all,[current.id]:(all[current.id] ?? []).filter((_,index) => index !== i)}))}>×</Button>
            </span>)}
            {isBusy && <span>带选区的消息须在当前回合结束后发送。</span>}
          </div>}
          <div className="chat-composer-row">
            <textarea
              id="porta-chat-input"
              className="ui-textarea chat-composer-input"
              rows={2}
              placeholder={
                isBusy
                  ? "输入补充说明（Ctrl+Enter 加入顺序队列，或点右侧立即插话）…"
                  : "输入任务指令（Ctrl+Enter 发送）…"
              }
              value={ws.input}
              onChange={(e) => ws.setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  if (isBusy) {
                    void ws.enqueueInput(false);
                  } else {
                    void ws.sendTurn();
                  }
                }
              }}
            />
            <div className="chat-composer-btns">
              {isBusy ? (
                <>
                  <Button
                    disabled={!ws.input.trim() || Boolean(ws.submission.pending) || (isBusy && quotes.length > 0)}
                    onClick={() => ws.enqueueInput(false)}
                  >
                    <Icon name="layers" size={13} />
                    加入队列
                  </Button>
                  <Button
                    variant="primary"
                    disabled={!ws.input.trim() || Boolean(ws.submission.pending) || (isBusy && quotes.length > 0)}
                    onClick={() => ws.enqueueInput(true)}
                  >
                    <Icon name="bolt" size={13} />
                    {ws.engineChoice.codex ? "实时引导当前回合 (Codex Steer)" : "立即插话"}
                  </Button>
                  <Button variant="danger" onClick={ws.stopExplicit}>
                    <Icon name="stop" size={13} />
                    停止生成
                  </Button>
                </>
              ) : (
                <Button
                  variant="primary"
                  disabled={!ws.engineChoice.ready || !ws.input.trim() || Boolean(ws.submission.pending) || (isBusy && quotes.length > 0)}
                  onClick={ws.sendTurn}
                >
                  <Icon name="send" size={13} />
                  发送回合
                </Button>
              )}
            </div>
          </div>
        </footer>
      </section>}
    </div>
  );
}
