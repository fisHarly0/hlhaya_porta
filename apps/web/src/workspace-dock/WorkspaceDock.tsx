import { InlineNotice, Button } from "../ui";
import { useFilePanel } from "../shared/file-panel";
import { ArtifactViewerPane } from "./components/ArtifactViewerPane";
import { CheckRunnerPane } from "./components/CheckRunnerPane";
import { FileTreePane } from "./components/FileTreePane";
import { PreviewEditorPane } from "./components/PreviewEditorPane";
import { ProblemsBar } from "./components/ProblemsBar";
import "./workspace-dock.css";
import "./workspace-checks.css";
import "./workspace-artifacts.css";
import "./workspace-ide.css";

export function WorkspaceDock() {
  const dock = useFilePanel();
  if (!dock.open) return null;
  return (
    <aside className="porta-workspace-dock" aria-label="共享文件面板">
      <header className="wd-pane-heading">
        <div className="wd-heading-left">
          <strong>工作区文件</strong>
          <div className="wd-mode-tabs" role="tablist" aria-label="工作区面板模式">
            <button
              type="button"
              role="tab"
              aria-selected={dock.dockMode === "files"}
              className={"wd-mode-tab" + (dock.dockMode === "files" ? " is-active" : "")}
              onClick={() => dock.setDockMode("files")}
            >
              文件浏览
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={dock.dockMode === "checks"}
              className={"wd-mode-tab" + (dock.dockMode === "checks" ? " is-active" : "")}
              onClick={() => dock.setDockMode("checks")}
            >
              验证台
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={dock.dockMode === "artifact"}
              className={"wd-mode-tab" + (dock.dockMode === "artifact" ? " is-active" : "")}
              onClick={() => dock.setDockMode("artifact")}
            >
              产物预览
            </button>
          </div>
        </div>
        <Button size="sm" onClick={() => dock.setOpen(false)}>
          收起文件面板
        </Button>
      </header>
      {dock.notice && (
        <InlineNotice onDismiss={() => dock.setNotice("")}>{dock.notice}</InlineNotice>
      )}
      {dock.dockMode === "artifact" ? (
        <ArtifactViewerPane artifact={dock.activeArtifact} />
      ) : !dock.workspaces.length ? (
        <p>没有已授权的工作区。</p>
      ) : dock.dockMode === "checks" ? (
        <CheckRunnerPane />
      ) : (
        <>
          <div className="wd-split">
            <FileTreePane key={dock.workspaceId} />
            <PreviewEditorPane />
          </div>
          <ProblemsBar key={dock.workspaceId || "no-ws"} />
        </>
      )}
    </aside>
  );
}
