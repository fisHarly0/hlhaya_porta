import { InlineNotice, Button } from "../ui";
import { useFilePanel } from "../shared/file-panel";
import { FileTreePane } from "./components/FileTreePane";
import { PreviewEditorPane } from "./components/PreviewEditorPane";
import "./workspace-dock.css";

export function WorkspaceDock() {
  const dock = useFilePanel();
  if (!dock.open) return null;
  return <aside className="porta-workspace-dock" aria-label="共享文件面板">
    <header className="wd-pane-heading"><strong>工作区文件</strong>
      <Button size="sm" onClick={() => dock.setOpen(false)}>收起文件面板</Button></header>
    {dock.notice && <InlineNotice onDismiss={() => dock.setNotice("")}>{dock.notice}</InlineNotice>}
    {!dock.workspaces.length ? <p>没有已授权的工作区。</p> : <div className="wd-split">
      <FileTreePane key={dock.workspaceId}/><PreviewEditorPane/>
    </div>}
  </aside>;
}
