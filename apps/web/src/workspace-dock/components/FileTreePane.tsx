import { useCallback, useEffect, useMemo, useState } from "react";
import { useFilePanel } from "../../shared/file-panel";
import { Button } from "../../ui";
import { WorkspaceTreeModel, filterLoadedTreeRows } from "../tree-model";

// A new tree per root keeps a late page from replacing a different worktree's nodes.
export function FileTreePane() {
  const {workspaceId, workspaces, select, api, active, openFile} = useFilePanel();
  const model = useMemo(() => new WorkspaceTreeModel(), [api, workspaceId]);
  const [, render] = useState(0);
  const [filter, setFilter] = useState("");
  const load = useCallback(async (path: string, append = false) => {
    const cursor = append ? model.getNextCursor(path) : undefined;
    if (!workspaceId || (append && !cursor) || !model.beginLoad(path, append)) return;
    render(n => n + 1);
    try {
      const page = await api.listDirectory(workspaceId, {relativePath: path, limit: 32, cursor});
      model.commitLoad(path, page, append);
    } catch (e) { model.failLoad(path, String(e)); }
    render(n => n + 1);
  }, [workspaceId, model, api]);
  useEffect(() => { void load(""); }, [load]);
  const rows = filterLoadedTreeRows(model.flatten(Boolean(filter.trim())), filter);
  return <aside className="wd-tree-pane" aria-label="共享工作区文件树">
    <div className="wd-ws-switcher">
      <label htmlFor="wd-workspace-select">授权工作区</label>
      <select className="ui-select" id="wd-workspace-select" value={workspaceId} onChange={e => select(e.target.value)}>
        {workspaces.map(w => <option key={w.workspaceId} value={w.workspaceId}>{w.label} · {w.rootPath}</option>)}
      </select>
    </div>
    <div className="wd-filter-box"><label htmlFor="wd-filter">筛选已加载节点</label>
      <input id="wd-filter" className="ui-input" value={filter} onChange={e => setFilter(e.target.value)}/></div>
    <div role="tree" aria-label="项目目录树" className="wd-tree-scroll">
      {rows.map(row => {
        const node = row.node;
        if (!node) {
          if (row.kind === "directory-loading") return <div key={row.key}>正在读取目录…</div>;
          if (row.kind === "directory-error") return <div role="alert" key={row.key}>{row.errorMessage}
            <Button onClick={() => load(row.path)}>重新读取首页</Button></div>;
          return <Button data-directory-more={row.path} key={row.key} onClick={() => load(row.path,true)}>加载该目录下一页</Button>;
        }
        const dir = node.kind === "directory";
        return <button type="button" role="treeitem" key={row.key} data-path={node.relativePath}
          aria-expanded={dir ? model.isExpanded(row.path) : undefined} aria-selected={active?.path === row.path}
          className={`wd-tree-row wd-depth-${Math.min(5, row.depth)}`} onClick={() => {
            if (!dir) { void openFile(workspaceId, row.path); return; }
            const expanded = !model.isExpanded(row.path);
            model.setExpanded(row.path, expanded);
            render(n => n + 1);
            if (expanded && !model.hasLoaded(row.path)) void load(row.path);
          }}>{dir ? (model.isExpanded(row.path) ? "▾ " : "▸ ") : ""}{node.name}</button>;
      })}
      {!rows.length && <p>{filter ? "已加载节点无匹配。" : "此目录为空。"}</p>}
    </div>
  </aside>;
}
