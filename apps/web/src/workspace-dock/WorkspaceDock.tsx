import { InlineNotice } from "../ui";
import { FileTreePane } from "./components/FileTreePane";
import { PreviewEditorPane } from "./components/PreviewEditorPane";
import type { WorkspaceFsPort } from "./contracts";
import { useWorkspaceDock } from "./useWorkspaceDock";
import "./workspace-dock.css";

interface WorkspaceDockProps {
  port?: WorkspaceFsPort;
}

/**
 * 共享工作区文件树、多工作区隔离标签页与受控编辑面板（融合自 code-codex@37dae61 原创 MIT 核心）
 * 可在扩展工作台全屏挂载，亦可在 004 接入后作为 ChatZone / GitVaultZone 右侧共享抽屉唤出。
 */
export function WorkspaceDock({ port }: WorkspaceDockProps) {
  const dock = useWorkspaceDock(port);

  return (
    <div className="porta-workspace-dock">
      {dock.notice && (
        <InlineNotice tone="neutral" onDismiss={() => dock.setNotice("")}>
          {dock.notice}
        </InlineNotice>
      )}

      <div className="wd-split">
        <FileTreePane
          workspaces={dock.workspaces}
          activeWorkspaceId={dock.activeWorkspaceId}
          onSwitchWorkspace={dock.switchWorkspace}
          treeModel={dock.treeModel}
          rows={dock.visibleRows}
          loadedMatchCount={dock.loadedMatchCount}
          filterMode={dock.filterMode}
          onChangeFilterMode={dock.setFilterMode}
          filterQuery={dock.filterQuery}
          onChangeFilterQuery={dock.setFilterQuery}
          onRunFullSearch={dock.runFullSearch}
          searching={dock.searching}
          searchHits={dock.searchHits}
          activeRelativePath={
            dock.activeTab?.workspaceId === dock.activeWorkspaceId
              ? dock.activeTab.relativePath
              : undefined
          }
          discardedStaleLoads={dock.discardedStaleLoads}
          onToggleDirectory={dock.toggleDirectory}
          onLoadMoreDirectory={dock.loadMoreInDirectory}
          onOpenFile={dock.openFile}
          onSimulateStaleSwitch={dock.simulateStaleDirectorySwitch}
        />

        <PreviewEditorPane
          tabs={dock.tabs}
          activeTab={dock.activeTab}
          closingDirtyTabKey={dock.closingDirtyTabKey}
          selectionRange={dock.selectionRange}
          auditLedger={dock.auditLedger}
          onSelectTab={dock.setActiveTabKey}
          onRequestCloseTab={dock.requestCloseTab}
          onCancelCloseDirty={() => dock.setClosingDirtyTabKey(null)}
          onDiscardAndClose={dock.performCloseTab}
          onSaveAndClose={async (tabKey) => {
            const ok = await dock.saveManualEdit(tabKey);
            if (ok) dock.performCloseTab(tabKey, false);
          }}
          onStartEditing={dock.startEditingTab}
          onChangeDraft={dock.updateDraftText}
          onSaveManual={dock.saveManualEdit}
          onApplyAgentProposal={dock.applyPendingAgentProposal}
          onAcceptDiskOnConflict={dock.acceptDiskVersionOnConflict}
          onSelectLine={dock.selectLineNumber}
          onQuoteSelection={dock.quoteSelectionToChat}
          onSimulateExternalMutation={dock.simulateExternalChangeOnActiveTab}
          onRevertAuditRecord={dock.revertAuditRecord}
        />
      </div>
    </div>
  );
}
