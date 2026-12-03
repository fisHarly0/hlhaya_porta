import { Button, Icon, SectionHeader, Tag } from "../../ui";
import type { FileChangeAuditRecord } from "../contracts";
import { isDocumentEditable, isTabDirty, type WorkspaceTabRecord } from "../tab-draft-store";

interface PreviewEditorPaneProps {
  tabs: WorkspaceTabRecord[];
  activeTab: WorkspaceTabRecord | null;
  closingDirtyTabKey: string | null;
  selectionRange: [number, number] | null;
  auditLedger: FileChangeAuditRecord[];
  onSelectTab: (tabKey: string) => void;
  onRequestCloseTab: (tabKey: string) => void;
  onCancelCloseDirty: () => void;
  onDiscardAndClose: (tabKey: string, preserveDetached: boolean) => void;
  onSaveAndClose: (tabKey: string) => void;
  onStartEditing: (tabKey: string) => void;
  onChangeDraft: (tabKey: string, nextText: string) => void;
  onSaveManual: (tabKey: string, forceOverwriteBaseSha?: string) => void;
  onApplyAgentProposal: (tabKey: string) => void;
  onAcceptDiskOnConflict: (tabKey: string) => void;
  onSelectLine: (lineNo: number, extendRange: boolean) => void;
  onQuoteSelection: () => void;
  onSimulateExternalMutation: () => void;
  onRevertAuditRecord: (record: FileChangeAuditRecord) => void;
}

export function PreviewEditorPane({
  tabs,
  activeTab,
  closingDirtyTabKey,
  selectionRange,
  auditLedger,
  onSelectTab,
  onRequestCloseTab,
  onCancelCloseDirty,
  onDiscardAndClose,
  onSaveAndClose,
  onStartEditing,
  onChangeDraft,
  onSaveManual,
  onApplyAgentProposal,
  onAcceptDiskOnConflict,
  onSelectLine,
  onQuoteSelection,
  onSimulateExternalMutation,
  onRevertAuditRecord,
}: PreviewEditorPaneProps) {
  if (!activeTab) {
    return (
      <section className="wd-editor-empty">
        <div className="wd-empty-card">
          <Icon name="file" size={22} />
          <h4>从左侧选择项目文件查看或手改草稿</h4>
          <p>
            试试分别在「主仓 · main」与「界面工作树」下打开同名{" "}
            <code>apps/web/src/App.tsx</code>，或打开{" "}
            <code>packages/contracts/src/session.ts</code> 演练手改草稿与 Agent 提案冲突保护。
          </p>
        </div>
      </section>
    );
  }

  const { document: doc } = activeTab;
  const dirty = isTabDirty(activeTab);
  const editable = isDocumentEditable(doc);
  const lines = doc.text.split("\n");
  const scopedLedger = auditLedger.filter(
    (r) => r.workspaceId === activeTab.workspaceId && r.relativePath === activeTab.relativePath,
  );
  const eolLabel =
    doc.encoding.lineEnding === "crlf"
      ? "CRLF"
      : doc.encoding.lineEnding === "mixed"
        ? "MIXED 混合换行"
        : "LF";

  return (
    <section className="wd-editor-pane" aria-label="工作区文件预览与受控编辑区">
      {/* 多工作区复合键标签栏 */}
      <div className="wd-tab-strip" role="tablist" aria-label="打开的文件页签">
        {tabs.map((tab) => {
          const tabDirty = isTabDirty(tab);
          const isCurrent = tab.tabKey === activeTab.tabKey;
          return (
            <div
              key={tab.tabKey}
              className={`wd-tab-chip ${isCurrent ? "is-active" : ""}`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={isCurrent}
                className="wd-tab-select"
                onClick={() => onSelectTab(tab.tabKey)}
                title={`${tab.workspaceLabel} :: ${tab.relativePath}`}
              >
                <span className="wd-tab-ws">{tab.workspaceId}</span>
                <span className="mono">{tab.name}</span>
                {tabDirty && <span className="wd-dirty-dot" aria-label="存在未保存修改">●</span>}
              </button>
              <button
                type="button"
                aria-label={`关闭 ${tab.name}`}
                className="wd-tab-close"
                onClick={() => onRequestCloseTab(tab.tabKey)}
              >
                <Icon name="close" size={11} />
              </button>
            </div>
          );
        })}
      </div>

      {/* 关闭未保存页签内联确认条（不使用浏览器原生 confirm） */}
      {closingDirtyTabKey === activeTab.tabKey && (
        <div className="wd-inline-guard" role="alert">
          <span>
            页签 <code>{activeTab.relativePath}</code> 含未保存草稿：请选择保存后关闭或放弃草稿（也可暂存至 10 分钟内存恢复池）。
          </span>
          <div className="wd-row-actions">
            <Button size="sm" variant="primary" onClick={() => onSaveAndClose(activeTab.tabKey)}>
              保存并关闭
            </Button>
            <Button size="sm" onClick={() => onDiscardAndClose(activeTab.tabKey, true)}>
              暂存草稿池并关闭
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => onDiscardAndClose(activeTab.tabKey, false)}
            >
              彻底放弃
            </Button>
            <Button size="sm" variant="quiet" onClick={onCancelCloseDirty}>
              取消
            </Button>
          </div>
        </div>
      )}

      {/* 文件编码、换行、SHA-256 与动作工具栏 */}
      <header className="wd-doc-toolbar">
        <div className="wd-doc-meta mono">
          <span>{activeTab.relativePath}</span>
          <Tag tone="neutral">{doc.encoding.hasUtf8Bom ? "UTF-8 BOM" : "UTF-8"}</Tag>
          <Tag tone={doc.encoding.lineEnding === "mixed" ? "warn" : "info"}>{eolLabel}</Tag>
          <Tag tone="neutral">sha256:{doc.sha256.slice(0, 10)}</Tag>
        </div>

        <div className="wd-row-actions">
          <Button size="sm" onClick={onQuoteSelection}>
            <Icon name="chat" size={12} />
            {selectionRange
              ? `引用 L${selectionRange[0]}-L${selectionRange[1]} 到对话`
              : "引用文件到对话"}
          </Button>
          <Button size="sm" onClick={onSimulateExternalMutation}>
            模拟外部改磁盘
          </Button>
          {activeTab.editing ? (
            <Button
              size="sm"
              variant="primary"
              onClick={() => onSaveManual(activeTab.tabKey)}
            >
              <Icon name="check" size={12} />
              保存手改 (校验哈希)
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              disabled={!editable}
              onClick={() => onStartEditing(activeTab.tabKey)}
            >
              编辑草稿
            </Button>
          )}
        </div>
      </header>

      {/* 待批 Agent 提案条（与未保存手改共存时亮起双版本保护警告） */}
      {doc.pendingProposal && (
        <div className="wd-proposal-banner" role="region" aria-label="模型待批修改提案">
          <div className="wd-proposal-head">
            <div className="wd-doc-meta">
              <Tag tone="warn">模型提案 · 待批 #{doc.pendingProposal.approvalId}</Tag>
              <span>{doc.pendingProposal.summary}</span>
              <code className="mono">base:{doc.pendingProposal.targetBaseSha256.slice(0, 8)}</code>
            </div>
            <Button
              size="sm"
              variant="primary"
              onClick={() => onApplyAgentProposal(activeTab.tabKey)}
            >
              批准应用模型提案
            </Button>
          </div>
          {dirty && (
            <div className="wd-conflict-note">
              警告：当前页签同时存在未保存的人工手改草稿与待批模型提案！系统已同时保留两份内容；若先保存手改，旧提案将因前像哈希失配自动被拦截并提示模型刷新。
            </div>
          )}
          <pre className="wd-mini-diff mono">{doc.pendingProposal.diffPreview}</pre>
        </div>
      )}

      {/* 哈希冲突双版本并排保留区 */}
      {activeTab.conflictMessage && (
        <div className="wd-conflict-box" role="alert">
          <div className="wd-proposal-head">
            <strong>版本前像冲突保护：{activeTab.conflictMessage}</strong>
            {activeTab.conflictKind === "stale-proposal" ? (
              <Button
                size="sm"
                onClick={() => onAcceptDiskOnConflict(activeTab.tabKey)}
              >
                保留当前磁盘手改版（等待模型刷新提案）
              </Button>
            ) : (
              activeTab.conflictDiskDocument && (
                <div className="wd-row-actions">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      onSaveManual(activeTab.tabKey, activeTab.conflictDiskDocument!.sha256)
                    }
                  >
                    确认以我的手改覆盖最新磁盘版
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => onAcceptDiskOnConflict(activeTab.tabKey)}
                  >
                    采用磁盘新版并丢弃草稿
                  </Button>
                </div>
              )
            )}
          </div>
          {activeTab.conflictKind === "stale-proposal" && doc.pendingProposal ? (
            <div className="wd-conflict-grid">
              <div>
                <div className="wd-conflict-col-head">
                  当前磁盘已保存版本 (sha256:{doc.sha256.slice(0, 8)})
                </div>
                <pre className="wd-mini-diff mono">{doc.text}</pre>
              </div>
              <div>
                <div className="wd-conflict-col-head">
                  被拦截的过期模型提案 (基于旧 base:{doc.pendingProposal.targetBaseSha256.slice(0, 8)})
                </div>
                <pre className="wd-mini-diff mono">{doc.pendingProposal.proposedText}</pre>
              </div>
            </div>
          ) : (
            activeTab.conflictDiskDocument && (
              <div className="wd-conflict-grid">
                <div>
                  <div className="wd-conflict-col-head">我的当前草稿（已完整保留）</div>
                  <pre className="wd-mini-diff mono">{activeTab.draftText}</pre>
                </div>
                <div>
                  <div className="wd-conflict-col-head">
                    磁盘当前版本 (sha256:{activeTab.conflictDiskDocument.sha256.slice(0, 8)})
                  </div>
                  <pre className="wd-mini-diff mono">{activeTab.conflictDiskDocument.text}</pre>
                </div>
              </div>
            )
          )}
        </div>
      )}

      {/* 主文件渲染或文本编辑区（预览绝不执行内嵌脚本） */}
      <div className="wd-viewport">
        {doc.previewKind === "image" && doc.imageSvgDataUrl ? (
          <div className="wd-image-preview">
            <img src={doc.imageSvgDataUrl} alt={doc.name} />
          </div>
        ) : activeTab.editing ? (
          <textarea
            aria-label={`编辑 ${activeTab.relativePath}`}
            className="ui-textarea wd-editor-textarea mono"
            value={activeTab.draftText}
            onChange={(e) => onChangeDraft(activeTab.tabKey, e.target.value)}
          />
        ) : (
          <div className="wd-code-lines mono" role="region" aria-label="带行号只读原文">
            {lines.map((line, idx) => {
              const lineNo = idx + 1;
              const inRange =
                selectionRange !== null &&
                lineNo >= selectionRange[0] &&
                lineNo <= selectionRange[1];
              return (
                <div
                  key={lineNo}
                  className={`wd-code-row ${inRange ? "is-selected" : ""}`}
                >
                  <button
                    type="button"
                    className="wd-line-num"
                    title="点击选择起始行，按住 Shift 点击选择结束行"
                    onClick={(e) => onSelectLine(lineNo, e.shiftKey)}
                  >
                    {lineNo}
                  </button>
                  <span className="wd-line-text">{line || " "}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 三态来源区分台账（人工手改 / 模型提案 / 存档回退） */}
      {scopedLedger.length > 0 && (
        <footer className="wd-audit-strip" aria-label="本文件改动来源区分台账">
          <SectionHeader title="当前文件变更来源记录（区分手改、模型提案与回退）" />
          <div className="wd-audit-list">
            {scopedLedger.map((rec) => (
              <div key={rec.id} className="wd-audit-row">
                <div className="wd-doc-meta">
                  <Tag
                    tone={
                      rec.actor === "manual-save"
                        ? "info"
                        : rec.actor === "agent-proposal"
                          ? "ok"
                          : "warn"
                    }
                  >
                    {rec.actorLabel}
                  </Tag>
                  <span className="mono">
                    {rec.beforeSha256.slice(0, 8)} → {rec.afterSha256.slice(0, 8)}
                  </span>
                  <span className="mono">{rec.createdAt}</span>
                </div>
                {rec.actor !== "vault-restore" && doc.sha256 === rec.afterSha256 && (
                  <Button size="sm" onClick={() => onRevertAuditRecord(rec)}>
                    撤回此项改动
                  </Button>
                )}
              </div>
            ))}
          </div>
        </footer>
      )}
    </section>
  );
}
