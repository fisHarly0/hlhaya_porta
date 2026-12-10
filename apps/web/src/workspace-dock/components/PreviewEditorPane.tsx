import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { portaClient } from "../../shared/daemon-client";
import { formatPortaErrorMessage } from "../../shared/error-presenter";
import { useFilePanel } from "../../shared/file-panel";
import { ZoneErrorBoundary } from "../../shared/ZoneErrorBoundary";
import { dispatchZoneAction } from "../../shared/zone-bus";
import { Button } from "../../ui";
import { isDraftConflict, isTabDirty } from "../tab-draft-store";
import { sameRoot } from "../useWorkspaceDock";
import { ProposalComparison } from "../../shared/ProposalComparison";
import { FileReview } from "./FileReview";

const CodeMirrorEditor = lazy(() => import("./CodeMirrorEditor"));
const InlineDiffReviewPane = lazy(() => import("./InlineDiffReviewPane"));

export function PreviewEditorPane() {
  const p = useFilePanel();
  const {active, tabs, busy} = p;
  const linesRef = useRef<HTMLDivElement>(null);
  const doc = active?.doc;
  const lines = useMemo(() => doc?.text.split("\n") ?? [], [doc?.text]);
  const pageSize = 160;
  const [topLine, setTopLine] = useState(0);
  const top = Math.min(topLine, Math.max(0,Math.floor((lines.length - 1) / pageSize) * pageSize));
  const dirty = Boolean(active && isTabDirty(active));
  const conflict = Boolean(active && isDraftConflict(active));
  const [dismissedApprovals, setDismissedApprovals] = useState<Record<string, boolean>>({});
  const matchedApprovals = active && sameRoot(p.descriptor?.rootPath, p.binding?.path)
    ? p.binding?.approvals.filter(a => a.kind === "file-diff" && a.payload.file === active.path)
    : undefined;
  const proposal = matchedApprovals?.find(a => a.status === "pending");
  const docApprovalId = doc?.pendingProposal?.approvalId;
  const docAlreadySettled = Boolean(
    docApprovalId &&
      (dismissedApprovals[docApprovalId] ||
        matchedApprovals?.some(a => a.id === docApprovalId && a.status !== "pending")),
  );
  const approvalId = proposal?.id ?? (docAlreadySettled ? undefined : docApprovalId);
  const proposedText = typeof proposal?.payload.proposedText === "string"
    ? proposal.payload.proposedText
    : (docAlreadySettled ? undefined : doc?.pendingProposal?.proposedText);
  const snapshot = proposal?.fileSnapshots?.[0];
  const before = snapshot ? (snapshot.existedBefore ? snapshot.beforeSha256 : "") : doc?.pendingProposal?.targetBaseSha256;
  const staleProposal = Boolean(doc && before !== undefined && before !== doc.sha256);
  const [decidingProposal, setDecidingProposal] = useState(false);
  const mountedRef = useRef(true);
  const activeKeyRef = useRef(active?.key ?? "");
  activeKeyRef.current = active?.key ?? "";
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function decidePendingProposal(id: string, approve: boolean) {
    if (!active || decidingProposal || busy) return;
    const targetKey = active.key;
    const targetWs = active.workspaceId;
    const targetPath = active.path;
    setDecidingProposal(true);
    try {
      let updated = await portaClient.decideApproval(p.conn, id, approve);
      if (!mountedRef.current) return;
      if (updated.status !== "failed") {
        setDismissedApprovals((prev) => ({ ...prev, [id]: true }));
      }
      p.setBinding((prev) =>
        prev ? { ...prev, approvals: prev.approvals.map((a) => (a.id === id ? updated : a)) } : prev,
      );
      if (approve && updated.status === "approved") {
        for (let i = 0; i < 20 && updated.status === "approved"; i++) {
          await new Promise((r) => setTimeout(r, 50));
          if (!mountedRef.current) return;
          updated = await portaClient.getApproval(p.conn, id);
        }
        if (!mountedRef.current) return;
        p.setBinding((prev) =>
          prev ? { ...prev, approvals: prev.approvals.map((a) => (a.id === id ? updated : a)) } : prev,
        );
      }
      await p.read(targetWs, targetPath);
      await p.loadReview(targetKey, targetWs, targetPath);
      if (!mountedRef.current || activeKeyRef.current !== targetKey) return;
      if (!approve) {
        p.setNotice(`已拒绝 ${targetPath} 提案。`);
      } else if (updated.status === "applied") {
        p.setNotice(`已批准并应用 ${targetPath} 提案。`);
      } else if (updated.status === "failed") {
        p.setNotice(`提案 ${targetPath} 落盘失败，请刷新文件或查看对话审批详情。`);
      } else {
        p.setNotice(`已批准 ${targetPath} 提案（后台应用中，请稍后刷新查看最终结果）。`);
      }
    } catch (err) {
      if (mountedRef.current) p.setNotice(formatPortaErrorMessage(err));
    } finally {
      if (mountedRef.current) setDecidingProposal(false);
    }
  }
  const rangeStart = active?.range?.[0];
  useEffect(() => setTopLine(Math.floor(Math.max(0,(rangeStart ?? 1) - 1) / pageSize) * pageSize), [active?.key,rangeStart]);
  useEffect(() => {
    if (rangeStart) linesRef.current?.querySelector(`[data-line="${rangeStart}"]`)?.scrollIntoView({block:"nearest"});
  }, [active?.key, rangeStart, Boolean(doc), top]);
  return <section className="wd-editor-pane" aria-label="工作区文件预览与受控编辑区">
    <div className="wd-tab-strip" role="tablist" aria-label="打开的文件页签">
      {tabs.filter(t => t.workspaceId === p.workspaceId).map(t => <div className="wd-tab-chip" key={t.key}>
        <button role="tab" className="wd-tab-select" aria-selected={t.key === active?.key}
          data-workspace={t.workspaceId} data-path={t.path} onClick={() => p.select(t.workspaceId,t.key)}>
          {t.path}{isTabDirty(t) && " ●"}</button>
        <button className="wd-tab-close" aria-label={"关闭 " + t.path.split("/").at(-1)} onClick={() => p.close(t)}>×</button>
      </div>)}
    </div>
    {!active ? <p>从文件树选择要查看的文件。</p> :
      <div className="wd-document-scroll" data-workspace={active.workspaceId} data-path={active.path} data-sha256={doc?.sha256}>
        {p.closeKey === active.key && <div className="wd-inline-guard" role="alert">当前文件有未保存草稿。
          <Button disabled={busy} onClick={async () => { if (await p.mutate(active,"save")) p.close(active,true); }}>保存并关闭</Button>
          <Button onClick={() => p.close(active,true,true)}>暂存草稿并关闭</Button>
          <Button onClick={() => p.close(active,true)}>放弃草稿并关闭</Button>
          <Button onClick={() => p.setCloseKey("")}>继续编辑</Button>
        </div>}
        {active.readError && <p role="alert">{active.readError}</p>}
        {doc && <header className="wd-doc-toolbar"><code>{active.path}</code>
          <span>{doc.encoding.hasUtf8Bom ? "UTF-8 BOM" : "UTF-8"} · {doc.encoding.lineEnding.toUpperCase()} · {doc.encoding.byteLength} B</span>
          <code title={doc.sha256}>{doc.sha256.slice(0,12)}</code>
          {doc.readonlyReason && <span>{doc.readonlyReason}</span>}
          <div className="wd-row-actions">
            {!active.draft && <Button size="sm" disabled={Boolean(doc.readonlyReason)} onClick={() =>
              p.modify(active.key, t => ({...t, draft: {text:doc.text,baseText:doc.text,baseSha:doc.sha256}}))}>编辑草稿</Button>}
            {active.draft && <Button size="sm" variant="primary" disabled={!dirty || busy} onClick={() => p.mutate(active,"save")}>保存手改</Button>}
            {!active.draft && <Button size="sm" disabled={!active.range} onClick={() => {
              if (p.quote()) { p.setOpen(false); dispatchZoneAction({type:"switch_zone",target:"chat"}); }
            }}>引用到对话</Button>}
          </div>
        </header>}
        {(conflict || staleProposal || (dirty && proposedText !== undefined)) && <div role="alert" className="wd-conflict-box" data-draft-conflict>
          <strong>{conflict ? "磁盘已变化，草稿已保留" : staleProposal ? "旧提案的前像已变化，请按新版差异重新审批" : "当前草稿与待批模型提案涉及同一文件"}</strong>
          <div className="wd-conflict-grid">
            {active.draft && <div>我的草稿<pre className="wd-mini-diff">{active.draft.text}</pre></div>}
            <div>磁盘新版<pre className="wd-mini-diff">{doc?.text ?? active.readError}</pre></div>
          </div>
          {proposedText !== undefined && doc && <ProposalComparison disk={doc.text} proposed={proposedText}/>}
          {active.draft &&
          <Button onClick={() => p.modify(active.key,t=>({...t,draft:undefined}))}>采用磁盘新版并丢弃草稿</Button>}
        </div>}
        {doc && proposedText !== undefined && !conflict && !staleProposal && !dirty && (
          <ZoneErrorBoundary zoneName="内联差异审批">
            <Suspense fallback={null}>
              <InlineDiffReviewPane
                filePath={active.path}
                diskText={doc.text}
                proposedText={proposedText}
                approvalId={approvalId}
                stale={staleProposal}
                busy={busy || decidingProposal}
                onApprove={(id) => void decidePendingProposal(id, true)}
                onReject={(id) => void decidePendingProposal(id, false)}
              />
            </Suspense>
          </ZoneErrorBoundary>
        )}
        {active.draft ? (
          <ZoneErrorBoundary zoneName="代码编辑器">
            <Suspense
              fallback={
                <div className="porta-zone-loading mono" role="status">
                  正在加载 CodeMirror 6 编辑器…
                </div>
              }
            >
              <CodeMirrorEditor
                docKey={active.key}
                filePath={active.path}
                value={active.draft.text}
                disabled={busy}
                scrollToLine={rangeStart}
                onChange={(text) => {
                  p.modify(active.key, (t) =>
                    t.draft ? { ...t, draft: { ...t.draft, text } } : t,
                  );
                }}
                onSave={() => {
                  if (dirty && !busy) void p.mutate(active, "save");
                }}
              />
            </Suspense>
          </ZoneErrorBoundary>
        ) : doc && <div ref={linesRef} className="wd-code-lines mono" role="region" aria-label="带行号只读原文">
          {lines.length > pageSize && <nav aria-label="原文分页">
            <Button size="sm" disabled={top===0} onClick={() => setTopLine(top-pageSize)}>上一页</Button>
            <span>{top+1}–{Math.min(lines.length,top+pageSize)} / {lines.length} 行</span>
            <Button size="sm" disabled={top+pageSize>=lines.length} onClick={() => setTopLine(top+pageSize)}>下一页</Button>
            <Button size="sm" onClick={() => setTopLine(Math.floor((lines.length-1)/pageSize)*pageSize)}>末页</Button>
          </nav>}
          {lines.slice(top,top+pageSize).map((line,i) => {
            const n = top + i + 1, selected = active.range && n >= active.range[0] && n <= active.range[1];
            return <div key={n} className={"wd-code-row" + (selected ? " is-selected" : "")}>
              <button type="button" className="wd-line-num" data-line={n} aria-pressed={Boolean(selected)}
                title="点击选行，Shift 点击扩展选区" onClick={e => {
                  const start = e.shiftKey ? active.range?.[0] ?? n : n;
                  p.modify(active.key,t=>({...t,range:[Math.min(start,n),Math.max(start,n)]}));
                }}>{n}</button><span className="wd-line-text">{line || " "}</span></div>;
          })}
        </div>}
        <FileReview/>
      </div>}
  </section>;
}
