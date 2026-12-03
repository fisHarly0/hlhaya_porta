import type { DaemonConnectionConfig } from "../../shared/daemon-client";
import { Button, Icon, InlineNotice, Tag } from "../../ui";
import { SaveInspector } from "./components/SaveInspector";
import { SaveMapCanvas } from "./components/SaveMapCanvas";
import { useGitVault } from "./hooks/useGitVault";
import "./git-vault.css";

interface GitVaultZoneProps {
  conn: DaemonConnectionConfig;
  activeSessionId?: string;
  focusSha?: string;
}

export function GitVaultZone({ conn, activeSessionId, focusSha }: GitVaultZoneProps) {
  const vault = useGitVault(conn, activeSessionId, focusSha);
  const { snapshot } = vault;
  const isRemote = conn.mode !== "mock";

  return (
    <div className="zone-git-vault">
      {/* 平行试验线切换条（融合增强自 gitviz IfLinesPanel.jsx） */}
      <header className="gv-iflines-bar">
        <div className="gv-branch-strip" role="group" aria-label="本地分支与并行工作树">
          {snapshot.branches.map((branch) => (
            <button
              key={branch.name}
              type="button"
              className={`gv-branch-chip ${branch.isCurrent ? "is-current" : ""}`}
              disabled={
                !isRemote && !branch.isCurrent && snapshot.guard.blocksBranchCheckoutOrReset
              }
              title={
                branch.worktreePath
                  ? `工作树: ${branch.worktreePath}`
                  : isRemote ? `查看分支 ${branch.name} 的提交` : `切换到分支 ${branch.name}`
              }
              onClick={() => {
                if (isRemote || branch.isCurrent) {
                  vault.selectNode(branch.headSha, false);
                  return;
                }
                vault.setPendingAction({
                  kind: "switch-branch",
                  branchName: branch.name,
                  targetSha: branch.headSha,
                });
              }}
            >
              <Icon name="branch" size={12} />
              <span>{branch.name}</span>
              <span>{branch.headSha.slice(0, 7)}</span>
            </button>
          ))}
        </div>

        <div className="gv-toolbar-group">
          <Tag tone={snapshot.guard.isClean ? "ok" : "warn"}>
            {snapshot.guard.isClean
              ? "工作区干净"
              : `未提交修改 ${snapshot.guard.unstagedCount}`}
          </Tag>
          {isRemote ? (
            <>
              <Button
                size="sm"
                disabled={vault.loadingHistory}
                onClick={() => vault.refreshRemoteHistory(undefined)}
              >
                <Icon name="refresh" size={12} />
                刷新实时历史
              </Button>
              {snapshot.hasMore && (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={vault.loadingHistory}
                  onClick={vault.loadMoreHistory}
                >
                  加载更多存档
                </Button>
              )}
            </>
          ) : (
            <Button size="sm" onClick={vault.toggleDirtyGuardDemo}>
              {snapshot.guard.isClean ? "模拟未提交改动锁" : "清除模拟未提交锁"}
            </Button>
          )}
        </div>
      </header>

      {/* 搜索、连续存档折叠、邻域聚焦与 A/B 对比工具条 */}
      <div className="gv-toolbar">
        <div className="gv-toolbar-group">
          <label className="gv-search-box">
            <Icon name="search" size={13} />
            <input
              aria-label="搜索存档说明、作者或提交号"
              className="gv-search-input"
              placeholder="搜索说明、作者、SHA…"
              value={vault.query}
              onChange={(e) => vault.setQuery(e.target.value)}
            />
            {vault.query && (
              <Button
                size="sm"
                variant="quiet"
                aria-label="清空搜索"
                onClick={() => vault.setQuery("")}
              >
                <Icon name="close" size={12} />
              </Button>
            )}
          </label>

          <select
            aria-label="聚焦特定分支路径"
            className="ui-select"
            value={vault.focusBranchSha}
            onChange={(e) => vault.setFocusBranchSha(e.target.value)}
          >
            <option value="">全部可达路径</option>
            {snapshot.branches.map((b) => (
              <option key={b.name} value={b.headSha}>
                聚焦路径：{b.name}
              </option>
            ))}
          </select>

          <Button
            size="sm"
            variant={vault.compact ? "primary" : "default"}
            onClick={() => {
              vault.setCompact((v) => !v);
              vault.resetFolds();
            }}
          >
            <Icon name="layers" size={13} />
            {vault.compact
              ? `连续折叠 (${vault.foldedGroupCount} 段)`
              : "逐个展开全部"}
          </Button>

          {vault.expandedGroups.size > 0 && vault.compact && (
            <Button size="sm" variant="quiet" onClick={vault.resetFolds}>
              重新收起已展开段
            </Button>
          )}
        </div>

        <div className="gv-toolbar-group">
          <Button
            size="sm"
            variant={vault.nearbyRadius !== null ? "primary" : "default"}
            onClick={() => vault.setNearbyRadius((r) => (r === null ? 2 : null))}
          >
            {vault.nearbyRadius !== null ? `仅看前后 ${vault.nearbyRadius} 步` : "只看节点附近"}
          </Button>
          <Button size="sm" onClick={() => vault.setHorizontal((h) => !h)}>
            {vault.horizontal ? "切换竖向地图" : "切换横向地图"}
          </Button>
          <Button
            size="sm"
            variant={vault.comparing ? "primary" : "default"}
            onClick={() => {
              const next = !vault.comparing;
              vault.setComparing(next);
              vault.setComparePair(next ? [vault.selectedSha] : []);
            }}
          >
            <Icon name="compare" size={13} />
            {vault.comparing ? "退出 A/B 对比" : "比较两个存档"}
          </Button>
        </div>
      </div>

      {vault.selectedSha !== snapshot.headSha && !vault.comparing && (
        <InlineNotice tone="neutral">
          正在只读预览历史存档 <code>{vault.selectedSha.slice(0, 7)}</code>，磁盘实际文件仍位于{" "}
          <code>{snapshot.headSha.slice(0, 7)}</code>。
        </InlineNotice>
      )}

      {vault.notice && (
        <InlineNotice tone="neutral" onDismiss={() => vault.setNotice("")}>
          {vault.notice}
        </InlineNotice>
      )}

      <div className="gv-workbench">
        <SaveMapCanvas
          layout={vault.layout}
          headSha={snapshot.headSha}
          selectedSha={vault.selectedSha}
          comparing={vault.comparing}
          comparePair={vault.comparePair}
          matchingShas={vault.matchingShas}
          lineageShas={vault.lineageShas}
          hasQueryOrFocus={Boolean(vault.query.trim() || vault.focusBranchSha)}
          horizontal={vault.horizontal}
          scale={vault.scale}
          onSelectNode={vault.selectNode}
          onExpandFold={vault.expandFoldGroup}
          onZoom={vault.adjustZoom}
          onResetZoom={() => vault.setScale(1)}
          onLocateHead={() => vault.selectNode(snapshot.headSha, false)}
        />

        {vault.selectedNode && (
          <SaveInspector readOnly={conn.mode !== "mock"}
            snapshot={snapshot}
            selectedNode={vault.selectedNode}
            detail={vault.currentDetail}
            detailError={vault.detailError}
            retryDetail={vault.retryDetail}
            files={vault.displayedFiles}
            activeDiffPath={vault.activeDiffPath}
            onToggleDiffPath={(p) =>
              vault.setActiveDiffPath(vault.activeDiffPath === p ? null : p)
            }
            comparing={vault.comparing}
            comparePair={vault.comparePair}
            onStartCompareWithHead={() => {
              vault.setComparing(true);
              vault.setComparePair([snapshot.headSha, vault.selectedNode.sha]);
            }}
            pendingAction={vault.pendingAction}
            onRequestAction={vault.setPendingAction}
            onConfirmAction={vault.confirmPendingAction}
            ledger={vault.ledger}
          />
        )}
      </div>
    </div>
  );
}
