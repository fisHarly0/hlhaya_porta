import { Button, Icon, Tag } from "../../ui";
import type {
  FlatWorkspaceRow,
  WorkspaceDescriptor,
  WorkspaceSearchHit,
} from "../contracts";
import type { WorkspaceTreeModel } from "../tree-model";

interface FileTreePaneProps {
  workspaces: WorkspaceDescriptor[];
  activeWorkspaceId: string;
  onSwitchWorkspace: (workspaceId: string) => void;
  treeModel: WorkspaceTreeModel;
  rows: FlatWorkspaceRow[];
  loadedMatchCount: number;
  filterMode: "tree" | "search";
  onChangeFilterMode: (mode: "tree" | "search") => void;
  filterQuery: string;
  onChangeFilterQuery: (q: string) => void;
  onRunFullSearch: () => void;
  searching: boolean;
  searchHits: WorkspaceSearchHit[];
  activeRelativePath?: string;
  discardedStaleLoads: number;
  onToggleDirectory: (dirPath: string) => void;
  onLoadMoreDirectory: (dirPath: string) => void;
  onOpenFile: (workspaceId: string, relativePath: string, jumpLine?: number) => void;
  onSimulateStaleSwitch: () => void;
}

export function FileTreePane({
  workspaces,
  activeWorkspaceId,
  onSwitchWorkspace,
  treeModel,
  rows,
  loadedMatchCount,
  filterMode,
  onChangeFilterMode,
  filterQuery,
  onChangeFilterQuery,
  onRunFullSearch,
  searching,
  searchHits,
  activeRelativePath,
  discardedStaleLoads,
  onToggleDirectory,
  onLoadMoreDirectory,
  onOpenFile,
  onSimulateStaleSwitch,
}: FileTreePaneProps) {
  const currentWs = workspaces.find((w) => w.workspaceId === activeWorkspaceId);

  return (
    <aside className="wd-tree-pane" aria-label="共享工作区文件树">
      <div className="wd-ws-switcher">
        <label className="wd-label" htmlFor="wd-workspace-select">
          当前授权工作树（标签与草稿按工作区物理隔离）
        </label>
        <select
          id="wd-workspace-select"
          className="ui-select mono"
          value={activeWorkspaceId}
          onChange={(e) => onSwitchWorkspace(e.target.value)}
        >
          {workspaces.map((ws) => (
            <option key={ws.workspaceId} value={ws.workspaceId}>
              {ws.label} ({ws.branch})
            </option>
          ))}
        </select>
        {currentWs && <div className="wd-root-path mono">{currentWs.rootPath}</div>}
      </div>

      <div className="wd-filter-box">
        <div className="wd-filter-tabs" role="tablist" aria-label="筛选范围切换">
          <Button
            size="sm"
            variant={filterMode === "tree" ? "primary" : "default"}
            onClick={() => onChangeFilterMode("tree")}
          >
            筛选已加载树
          </Button>
          <Button
            size="sm"
            variant={filterMode === "search" ? "primary" : "default"}
            onClick={() => onChangeFilterMode("search")}
          >
            搜索整个项目
          </Button>
          <Button
            size="sm"
            variant="quiet"
            title="演练目录异步枚举未返回时切走工作树，验证旧响应被安全丢弃"
            onClick={onSimulateStaleSwitch}
          >
            迟到丢弃演练 ({discardedStaleLoads})
          </Button>
        </div>

        <div className="wd-filter-input-row">
          <input
            aria-label={filterMode === "tree" ? "筛选已加载文件节点" : "全仓受控文本检索"}
            className="ui-input wd-filter-input"
            placeholder={
              filterMode === "tree"
                ? "筛选当前已展开节点（不触发全盘扫描）…"
                : "输入关键字搜索全仓正文…"
            }
            value={filterQuery}
            onChange={(e) => onChangeFilterQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && filterMode === "search") {
                e.preventDefault();
                onRunFullSearch();
              }
            }}
          />
          {filterMode === "search" && (
            <Button size="sm" variant="primary" disabled={searching} onClick={onRunFullSearch}>
              <Icon name="search" size={12} />
              检索
            </Button>
          )}
        </div>

        {filterMode === "tree" && filterQuery.trim() && (
          <div className="wd-filter-meta">
            仅在已加载目录内命中 {loadedMatchCount} 项（保留祖先缩进层级）
          </div>
        )}
      </div>

      {filterMode === "search" && filterQuery.trim() ? (
        <div className="wd-tree-scroll" role="list" aria-label="全仓文本检索命中列表">
          {searchHits.length === 0 ? (
            <div className="wd-empty-hint">
              {searching ? "正在检索受控工作区文本…" : "点击「检索」查询当前工作区全部文本文件"}
            </div>
          ) : (
            searchHits.map((hit, idx) => (
              <button
                key={`${hit.relativePath}:${hit.lineNumber}:${idx}`}
                type="button"
                className="wd-search-hit"
                onClick={() =>
                  onOpenFile(hit.workspaceId, hit.relativePath, hit.lineNumber)
                }
              >
                <div className="wd-hit-head mono">
                  <span>{hit.relativePath}</span>
                  <Tag tone="info">L{hit.lineNumber}</Tag>
                </div>
                <div className="wd-hit-line mono">{hit.linePreview}</div>
              </button>
            ))
          )}
        </div>
      ) : (
        <div className="wd-tree-scroll" role="tree" aria-label="项目目录树">
          {rows.map((row) => {
            const indentClass = `wd-depth-${Math.min(row.depth, 5)}`;
            if (row.kind === "directory-loading") {
              return (
                <div key={row.key} className={`wd-tree-status ${indentClass}`}>
                  正在分页读取目录…
                </div>
              );
            }
            if (row.kind === "directory-error") {
              return (
                <div key={row.key} className={`wd-tree-status wd-tree-status--err ${indentClass}`}>
                  读取失败：{row.errorMessage}
                </div>
              );
            }
            if (row.kind === "more") {
              return (
                <button
                  key={row.key}
                  type="button"
                  className={`wd-tree-more ${indentClass}`}
                  onClick={() => onLoadMoreDirectory(row.path)}
                >
                  <Icon name="plus" size={11} />
                  <span>加载该目录下一页…</span>
                </button>
              );
            }

            const node = row.node!;
            const isDir = node.kind === "directory";
            const expanded = isDir && treeModel.isExpanded(node.relativePath);
            const selected = !isDir && activeRelativePath === node.relativePath;

            return (
              <button
                key={row.key}
                type="button"
                role="treeitem"
                aria-expanded={isDir ? expanded : undefined}
                aria-selected={selected}
                className={`wd-tree-row ${indentClass} ${selected ? "is-selected" : ""}`}
                onClick={() => {
                  if (isDir) onToggleDirectory(node.relativePath);
                  else onOpenFile(activeWorkspaceId, node.relativePath);
                }}
              >
                <span className="wd-tree-name">
                  <Icon
                    name={isDir ? (expanded ? "chevronDown" : "chevronRight") : "file"}
                    size={12}
                  />
                  <span className="mono">{node.name}</span>
                </span>
                {node.change && (
                  <Tag tone={node.change === "modified" ? "warn" : "ok"}>{node.change}</Tag>
                )}
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
}
