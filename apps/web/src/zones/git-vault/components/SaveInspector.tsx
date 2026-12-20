import { useState } from "react";
import { useFilePanel } from "../../../shared/file-panel";
import { FilePatchView } from "./FilePatchView";
import type { GitGraphSnapshot, GitSaveNode } from "@hlhaya-porta/contracts";
import { dispatchZoneAction } from "../../../shared/zone-bus";
import { Button, Icon, SectionHeader, Tag } from "../../../ui";
import type { FileDiffPatch, GitOperationRecord, RichCommitDetail } from "../fixtures";
import type { PendingVaultAction } from "../hooks/useGitVault";

interface SaveInspectorProps {
  snapshot: GitGraphSnapshot;
  readOnly: boolean;
  selectedNode: GitSaveNode;
  detail?: RichCommitDetail;
  detailError?: string;
  retryDetail: () => void;
  files: FileDiffPatch[];
  activeDiffPath: string | null;
  onToggleDiffPath: (path: string) => void;
  comparing: boolean;
  comparePair: string[];
  onStartCompareWithHead: () => void;
  pendingAction: PendingVaultAction | null;
  onRequestAction: (action: PendingVaultAction | null) => void;
  onConfirmAction: (inputName?: string) => void;
  ledger: GitOperationRecord[];
}

const STATUS_BADGE: Record<FileDiffPatch["status"], { label: string; tone: "ok" | "warn" | "danger" | "info" }> = {
  added: { label: "新增", tone: "ok" },
  modified: { label: "修改", tone: "info" },
  deleted: { label: "删除", tone: "danger" },
  renamed: { label: "重命名", tone: "warn" },
};

export function SaveInspector({
  snapshot, readOnly,
  selectedNode,
  detail,
  detailError,
  retryDetail,
  files,
  activeDiffPath,
  onToggleDiffPath,
  comparing,
  comparePair,
  onStartCompareWithHead,
  pendingAction,
  onRequestAction,
  onConfirmAction,
  ledger,
}: SaveInspectorProps) {
  const panel = useFilePanel();
  const [nameInput, setNameInput] = useState("");
  const [ledgerOpen, setLedgerOpen] = useState(false);

  const openNamedAction = (action: PendingVaultAction) => {
    if ("defaultName" in action) setNameInput(action.defaultName);
    else setNameInput("");
    onRequestAction(action);
  };

  return (
    <aside className="gv-inspector" aria-label="存档检查与操作面板">
      <SectionHeader
        title={comparing ? "跨存档只读对比" : selectedNode.sha === snapshot.headSha ? "当前工作区存档" : "历史存档只读预览"}
        actions={<Tag tone="neutral">只读检查</Tag>}
      />

      {comparing ? (
        <div className="gv-summary-block">
          <div className="gv-compare-pair mono">
            <Tag tone="info">A: {comparePair[0]?.slice(0, 7) ?? "未选"}</Tag>
            <span>→</span>
            <Tag tone="info">B: {comparePair[1]?.slice(0, 7) ?? "请在图中再点选一个存档"}</Tag>
          </div>
          <p className="gv-muted-copy">
            {readOnly ? "请选择单笔提交查看相对第一父提交的补丁。跨提交对比尚未接入。" : "点击下方变更文件可展开行级差异。"}
          </p>
        </div>
      ) : (
        <div className="gv-summary-block">
          <div className="gv-commit-meta-row">
            <code>{selectedNode.shortSha}</code>
            {selectedNode.parents.length > 1 && <Tag tone="warn">合并存档</Tag>}
            {selectedNode.refs.map((r) => (
              <Tag key={r} tone="info">
                {r}
              </Tag>
            ))}
          </div>
          <h4 className="gv-commit-subject">{selectedNode.subject}</h4>
          <div className="gv-muted-copy">
            {selectedNode.authorName} · <span className="mono">{selectedNode.authoredAt}</span>
          </div>
          {detail?.body && <p className="gv-commit-body">{detail.body}</p>}
          {detail?.linkedSessionId && (
            <Button
              size="sm"
              onClick={() =>
                dispatchZoneAction({
                  type: "open_session_in_chat",
                  sessionId: detail.linkedSessionId!,
                })
              }
            >
              <Icon name="chat" size={13} />
              跳回产生此存档的对话会话
            </Button>
          )}
        </div>
      )}

      {/* 内联确认条（遵循 Operate 原则：不用突兀浏览器弹窗，操作前展示明确边界与回退保证） */}
      {pendingAction && (
        <div className="gv-confirm-box" role="region" aria-label="Git 操作确认">
          <strong className="gv-confirm-title">
            {pendingAction.kind === "create-worktree" && "新建独立 Worktree 试验目录"}
            {pendingAction.kind === "create-branch" && "在此存档点新建分支"}
            {pendingAction.kind === "restore-save" && "保留历史恢复到此存档"}
            {pendingAction.kind === "switch-branch" && `切换当前工作分支至 ${pendingAction.branchName}`}
          </strong>
          {"defaultName" in pendingAction && (
            <label className="gv-confirm-field">
              <span>名称</span>
              <input
                className="ui-input ui-input--mono"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
              />
            </label>
          )}
          <p className="gv-muted-copy">
            {pendingAction.kind === "create-worktree" &&
              `将在工作区独立 worktree 目录 (.worktrees/) 下建立试验树，主仓 (${snapshot.headSha}) 与未提交修改完全不动。`}
            {pendingAction.kind === "create-branch" &&
              "仅在目标提交创建分支指针，不切换当前工作区文件。"}
            {pendingAction.kind === "restore-save" &&
              `核对当前 HEAD=${snapshot.guard.observedHeadSha} 无未提交冲突后，生成一笔新提交恢复内容，不抹除中间历史。`}
            {pendingAction.kind === "switch-branch" &&
              "切换分支会同步更新工作区文件，已确认当前无未提交修改。"}
          </p>
          <div className="gv-confirm-actions">
            <Button variant="primary" size="sm" onClick={() => onConfirmAction(nameInput)}>
              <Icon name="check" size={13} />
              确认执行
            </Button>
            <Button size="sm" onClick={() => onRequestAction(null)}>
              取消
            </Button>
          </div>
        </div>
      )}

      {!readOnly && !comparing && !pendingAction && (
        <div className="gv-action-stack">
          <div className="gv-action-row">
            <Button
              variant="primary"
              onClick={() =>
                openNamedAction({
                  kind: "create-worktree",
                  targetSha: selectedNode.sha,
                  defaultName: `trial-${selectedNode.shortSha}`,
                })
              }
            >
              <Icon name="fork" size={14} />
              开独立 Worktree 试一版
            </Button>
            {selectedNode.sha !== snapshot.headSha && (
              <Button onClick={onStartCompareWithHead}>
                <Icon name="compare" size={14} />
                与 HEAD 对比
              </Button>
            )}
          </div>

          <div className="gv-action-row">
            <Button
              size="sm"
              onClick={() =>
                openNamedAction({
                  kind: "create-branch",
                  targetSha: selectedNode.sha,
                  defaultName: `if-${selectedNode.shortSha}`,
                })
              }
            >
              <Icon name="plus" size={13} />
              在此建分支
            </Button>
            <Button
              size="sm"
              disabled={
                snapshot.guard.blocksBranchCheckoutOrReset ||
                selectedNode.sha === snapshot.headSha
              }
              title={
                snapshot.guard.blocksBranchCheckoutOrReset
                  ? "存在未提交修改，已自动锁定恢复"
                  : "生成新提交恢复到此存档"
              }
              onClick={() =>
                openNamedAction({ kind: "restore-save", targetSha: selectedNode.sha })
              }
            >
              <Icon name="history" size={13} />
              恢复此存档
            </Button>
          </div>

          {snapshot.guard.blocksBranchCheckoutOrReset && (
            <p className="gv-guard-note">
              检测到未提交修改：分支切换与存档恢复已锁定保护；如需试验请直接点上方「开独立 Worktree 试一版」。
            </p>
          )}
        </div>
      )}

      {/* 真实行级 Diff 文件列表 */}
      <SectionHeader
        title="文件变更与行级差异"
        actions={(!readOnly || detail) && <span className="mono gv-muted-copy">{files.length} 个文件</span>}
      />
      {readOnly && !comparing && !detail && (
        detailError ? <div role="alert">
          <p>提交详情加载失败 · {detailError}</p>
          <Button size="sm" onClick={retryDetail}>重试详情</Button>
        </div> : <p role="status">正在加载提交详情…</p>
      )}
      {readOnly && detail && !comparing && files.length === 0 && <p>此提交没有文件变更。</p>}
      <div className="gv-file-list">
        {files.map((file) => {
          const expanded = activeDiffPath === file.path;
          const meta = STATUS_BADGE[file.status];
          return (
            <div key={file.path} className="gv-file-item">
              <button
                type="button"
                className={`gv-file-row ${expanded ? "is-open" : ""}`}
                aria-expanded={expanded}
                onClick={() => onToggleDiffPath(file.path)}
              >
                <span className="gv-file-path">
                  <Icon name={expanded ? "chevronDown" : "chevronRight"} size={12} />
                  <span className="mono">{file.path}</span>
                </span>
                <span className="gv-file-stats mono">
                  <Tag tone={meta.tone}>{meta.label}</Tag>
                  <span className="gv-stat-add">+{file.additions}</span>
                  <span className="gv-stat-del">-{file.deletions}</span>
                </span>
              </button>
              {expanded && (
                <><FilePatchView file={file} readOnly={readOnly} />
                  {readOnly && !comparing && <div className="wd-row-actions">
                    <Button size="sm" onClick={() => panel.show(snapshot.repoRoot,file.path)}>查看工作区文件</Button>
                    <Button size="sm" onClick={() => panel.show(snapshot.repoRoot,file.path,undefined,selectedNode.sha)}>预览单文件恢复</Button>
                  </div>}</>
              )}
            </div>
          );
        })}
      </div>

      {/* 操作记录与回退账本（移植增强自 OperationHistory.jsx） */}
      <div className="gv-ledger">
        <button
          type="button"
          className="gv-ledger-toggle"
          aria-expanded={ledgerOpen}
          onClick={() => setLedgerOpen((v) => !v)}
        >
          <span className="gv-file-path">
            <Icon name={ledgerOpen ? "chevronDown" : "chevronRight"} size={12} />
            <span>操作记录与回退账本</span>
          </span>
          <Tag tone="neutral">{ledger.length}</Tag>
        </button>
        {ledgerOpen && (
          <div className="gv-ledger-list">
            {ledger.map((item) => (
              <div key={item.id} className="gv-ledger-row">
                <div className="gv-ledger-head">
                  <strong>{item.summary}</strong>
                  <span className="mono gv-muted-copy">{item.createdAt}</span>
                </div>
                <div className="gv-muted-copy mono">
                  前像: {item.beforeBranch}@{item.beforeHead.slice(0, 7)} → 结果:{" "}
                  {item.afterBranch}@{item.afterHead.slice(0, 7)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
