import { useMemo, useState } from "react";
import type { GitGraphSnapshot } from "@hlhaya-porta/contracts";
import { INITIAL_GIT_DETAILS, INITIAL_GIT_SNAPSHOT } from "../../shared/mock-data";
import { collectAncestors, layoutSaveHistory } from "./layout";

interface GitVaultZoneProps {
  focusSha?: string;
}

export function GitVaultZone({ focusSha }: GitVaultZoneProps) {
  const [snapshot, setSnapshot] = useState<GitGraphSnapshot>(INITIAL_GIT_SNAPSHOT);
  const [selectedSha, setSelectedSha] = useState<string>(focusSha ?? INITIAL_GIT_SNAPSHOT.headSha);
  const [comparing, setComparing] = useState(false);
  const [comparePair, setComparePair] = useState<string[]>([]);
  const [branchFilter, setBranchFilter] = useState<string>("");
  const [worktreeBanner, setWorktreeBanner] = useState<string>("");

  const visibleCommits = useMemo(() => {
    if (!branchFilter) return snapshot.nodes;
    const allowed = collectAncestors(branchFilter, snapshot.nodes);
    return snapshot.nodes.filter((n) => allowed.has(n.sha));
  }, [snapshot.nodes, branchFilter]);

  const graph = useMemo(
    () => layoutSaveHistory(visibleCommits, snapshot.headSha),
    [visibleCommits, snapshot.headSha],
  );

  const bySha = useMemo(() => new Map(graph.nodes.map((n) => [n.sha, n])), [graph.nodes]);
  const selectedNode = snapshot.nodes.find((n) => n.sha === selectedSha) ?? snapshot.nodes[0];
  const detail = INITIAL_GIT_DETAILS[selectedNode.sha];

  const handleNodeClick = (sha: string) => {
    setSelectedSha(sha);
    if (comparing) {
      setComparePair((prev) =>
        prev.length === 1 && prev[0] !== sha ? [prev[0], sha] : [sha],
      );
    }
  };

  const toggleDirtySimulation = () => {
    setSnapshot((prev) => {
      const nextClean = !prev.guard.isClean;
      return {
        ...prev,
        guard: {
          ...prev.guard,
          isClean: nextClean,
          unstagedCount: nextClean ? 0 : 2,
          blocksBranchCheckoutOrReset: !nextClean,
        },
      };
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      {/* Gitviz 状态护栏 */}
      <header
        style={{
          padding: "8px 14px",
          borderBottom: "1px solid var(--term-line)",
          background: "var(--term-panel)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <strong className="term-glow-text">GITVIZ // 存档版本地图</strong>
          <span className="term-tag info">{snapshot.currentBranch}</span>
          <code>{snapshot.headSha}</code>
          <span className={`term-tag ${snapshot.guard.isClean ? "ok" : "warn"}`}>
            {snapshot.guard.isClean ? "工作区干净" : `有未提交修改 (${snapshot.guard.unstagedCount})`}
          </span>
        </div>

        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <select
            aria-label="按分支聚焦路径"
            className="select"
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            style={{ padding: "3px 8px", fontSize: 11.5 }}
          >
            <option value="">全部可达分支 ({snapshot.branches.length})</option>
            {snapshot.branches.map((b) => (
              <option key={b.name} value={b.headSha}>
                {b.kind === "main" ? "主线: " : "试验线: "}
                {b.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={`btn btn-compact ${comparing ? "btn-primary" : ""}`}
            onClick={() => {
              setComparing((v) => !v);
              setComparePair(comparing ? [] : [selectedSha]);
            }}
          >
            {comparing ? "退出存档比较" : "A/B 存档比较"}
          </button>
          <button type="button" className="btn btn-compact" onClick={toggleDirtySimulation}>
            演练未提交保护
          </button>
        </div>
      </header>

      {selectedSha !== snapshot.headSha && (
        <div
          style={{
            padding: "6px 14px",
            borderBottom: "1px solid var(--term-line)",
            background: "var(--term-raised)",
            fontSize: 11.5,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span>
            正在只读预览存档 <code>{selectedSha}</code> · 实际磁盘文件仍停留在 <code>{snapshot.headSha}</code>
          </span>
          <button
            type="button"
            className="btn btn-compact"
            onClick={() => setSelectedSha(snapshot.headSha)}
          >
            返回当前 HEAD
          </button>
        </div>
      )}

      {worktreeBanner && (
        <div
          style={{
            padding: "6px 14px",
            borderBottom: "1px solid var(--term-fg)",
            background: "var(--term-wash)",
            fontSize: 11.5,
            display: "flex",
            justifyContent: "space-between",
          }}
        >
          <span>{worktreeBanner}</span>
          <button type="button" className="btn btn-compact" onClick={() => setWorktreeBanner("")}>
            已知晓
          </button>
        </div>
      )}

      {/* 主画布 + 右侧存档检查器 */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 340px", flex: 1, minHeight: 0 }}>
        <div style={{ overflow: "auto", padding: 12, background: "var(--term-bg)" }}>
          <svg
            width={graph.width}
            height={graph.height}
            role="img"
            aria-label="Git 存档有向无环图"
            style={{ display: "block" }}
          >
            {graph.edges.map((edge) => {
              const from = bySha.get(edge.from);
              const to = bySha.get(edge.to);
              if (!from || !to) return null;
              const x1 = from.x + 96;
              const y1 = from.y + 68;
              const x2 = to.x + 96;
              const y2 = to.y;
              const midY = (y1 + y2) / 2;
              return (
                <path
                  key={`${edge.from}-${edge.to}`}
                  d={`M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`}
                  fill="none"
                  stroke={from.lane === 0 ? "var(--term-fg)" : "var(--term-warn)"}
                  strokeWidth={edge.merge ? 1.5 : 2}
                  strokeDasharray={edge.merge ? "4 3" : undefined}
                  opacity={0.78}
                />
              );
            })}

            {graph.nodes.map((node) => {
              const isSelected = node.sha === selectedSha;
              const compareIdx = comparePair.indexOf(node.sha);
              const strokeColor = isSelected
                ? "var(--term-fg)"
                : node.lane === 0
                  ? "var(--term-line)"
                  : "var(--term-warn)";

              return (
                <g
                  key={node.sha}
                  transform={`translate(${node.x}, ${node.y})`}
                  style={{ cursor: "pointer" }}
                  onClick={() => handleNodeClick(node.sha)}
                >
                  <rect
                    width={192}
                    height={68}
                    fill={isSelected ? "var(--term-raised)" : "var(--term-panel)"}
                    stroke={strokeColor}
                    strokeWidth={isSelected ? 2 : 1}
                  />
                  <text x={10} y={19} fill="var(--term-fg)" fontSize={11} fontFamily="var(--font-mono)">
                    [{node.shortSha}] {node.isHead ? "★ HEAD" : node.lane > 0 ? "试验线" : "存档点"}
                  </text>
                  {compareIdx >= 0 && (
                    <text x={162} y={19} fill="var(--term-warn)" fontSize={11} fontWeight="bold">
                      {compareIdx === 0 ? "[A]" : "[B]"}
                    </text>
                  )}
                  <text x={10} y={39} fill="var(--term-bright)" fontSize={11.5} fontFamily="var(--font-mono)">
                    {node.subject.length > 22 ? `${node.subject.slice(0, 22)}…` : node.subject}
                  </text>
                  <text x={10} y={56} fill="var(--term-dim)" fontSize={10} fontFamily="var(--font-mono)">
                    {node.authorName} · {node.authoredAt.slice(5)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* 存档检查器 */}
        <aside
          style={{
            borderLeft: "1px solid var(--term-line)",
            background: "var(--term-panel)",
            padding: 14,
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
          aria-label="存档节点检查器"
        >
          <div className="term-heading">SAVE INSPECTOR // 存档详情</div>
          {comparing ? (
            <div>
              <strong style={{ color: "var(--term-bright)" }}>
                存档比较: {comparePair[0] ?? "待选 A"} → {comparePair[1] ?? "点选节点 B"}
              </strong>
              <p style={{ fontSize: 11.5, color: "var(--term-dim)" }}>
                比较仅只读扫描历史树差异，绝不改动当前工作区文件。
              </p>
            </div>
          ) : (
            <>
              <div>
                <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 4 }}>
                  <code>{selectedNode.shortSha}</code>
                  {selectedNode.refs.map((r) => (
                    <span key={r} className="term-tag info">
                      {r}
                    </span>
                  ))}
                </div>
                <strong style={{ color: "var(--term-bright)", display: "block", marginBottom: 6 }}>
                  {selectedNode.subject}
                </strong>
                <div style={{ fontSize: 11, color: "var(--term-dim)" }}>
                  作者: {selectedNode.authorName} · {selectedNode.authoredAt}
                </div>
                {detail?.body && (
                  <p style={{ fontSize: 11.5, color: "var(--term-text)", marginTop: 8 }}>
                    {detail.body}
                  </p>
                )}
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    setWorktreeBanner(
                      `已规划独立试验工作树: F:\\hlhaya_porta-worktrees\\trial-${selectedNode.shortSha}（原仓库未提交进度完整保留）`,
                    )
                  }
                >
                  从这里开独立 Worktree 试一版
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={
                    snapshot.guard.blocksBranchCheckoutOrReset ||
                    selectedNode.sha === snapshot.headSha
                  }
                  title={
                    snapshot.guard.blocksBranchCheckoutOrReset
                      ? "存在未提交修改，已阻止切换与恢复"
                      : "保留历史并恢复到此存档"
                  }
                >
                  恢复此存档（保留历史）
                </button>
                {snapshot.guard.blocksBranchCheckoutOrReset && (
                  <div style={{ fontSize: 11, color: "var(--term-warn)" }}>
                    [GUARD] 检测到未提交修改，切换分支与恢复存档已自动锁定；上方“开独立 Worktree”不受影响。
                  </div>
                )}
              </div>

              <div>
                <div className="term-heading">WORKTREES // 并行工作树</div>
                {snapshot.branches.map((b) => (
                  <div
                    key={b.name}
                    style={{
                      padding: "6px 8px",
                      border: "1px solid var(--term-line-soft)",
                      background: "var(--term-bg)",
                      marginBottom: 6,
                      fontSize: 11,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <strong style={{ color: b.kind === "main" ? "var(--term-fg)" : "var(--term-warn)" }}>
                        {b.name}
                      </strong>
                      <code>{b.headSha}</code>
                    </div>
                    <div style={{ color: "var(--term-dim)", fontSize: 10.5, marginTop: 2 }}>
                      {b.worktreePath}
                    </div>
                  </div>
                ))}
              </div>

              <div>
                <div className="term-heading">CHANGED FILES // 提交变更</div>
                {(detail?.files ?? []).length === 0 ? (
                  <div style={{ fontSize: 11, color: "var(--term-dim)" }}>
                    连接后端 Git Adapter 后按需加载任意历史节点文件级 Diff。
                  </div>
                ) : (
                  detail!.files.map((f) => (
                    <div
                      key={f.path}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        padding: "5px 0",
                        borderBottom: "1px solid var(--term-line-soft)",
                        fontSize: 11,
                      }}
                    >
                      <span>{f.path}</span>
                      <span>
                        <span style={{ color: "var(--term-ok)" }}>+{f.additions}</span>{" "}
                        <span style={{ color: "var(--term-danger)" }}>-{f.deletions}</span>
                      </span>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
