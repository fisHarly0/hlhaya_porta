import { useMemo, useState } from "react";
import type { GitGraphSnapshot } from "@hlhaya-porta/contracts";
import {
  collectAncestors,
  layoutSaveHistory,
  nearbySaveHistory,
  projectSaveHistory,
} from "../engine";
import {
  INITIAL_COMMIT_DETAILS,
  INITIAL_OPERATION_LEDGER,
  INITIAL_VAULT_SNAPSHOT,
  type FileDiffPatch,
  type GitOperationRecord,
  type RichCommitDetail,
} from "../fixtures";

export type PendingVaultAction =
  | { kind: "create-worktree"; targetSha: string; defaultName: string }
  | { kind: "create-branch"; targetSha: string; defaultName: string }
  | { kind: "restore-save"; targetSha: string }
  | { kind: "switch-branch"; branchName: string; targetSha: string };

let cachedSnapshot: GitGraphSnapshot = INITIAL_VAULT_SNAPSHOT;
let cachedDetails: Record<string, RichCommitDetail> = INITIAL_COMMIT_DETAILS;
let cachedLedger: GitOperationRecord[] = INITIAL_OPERATION_LEDGER;

export function useGitVault(focusSha?: string) {
  const [snapshot, setSnapshotState] = useState<GitGraphSnapshot>(() => cachedSnapshot);
  const [details, setDetailsState] = useState<Record<string, RichCommitDetail>>(() => cachedDetails);
  const [ledger, setLedgerState] = useState<GitOperationRecord[]>(() => cachedLedger);

  const [selectedSha, setSelectedSha] = useState<string>(focusSha ?? cachedSnapshot.headSha);
  const [comparing, setComparing] = useState(false);
  const [comparePair, setComparePair] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [focusBranchSha, setFocusBranchSha] = useState<string>("");
  const [compact, setCompact] = useState(true);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set());
  const [nearbyRadius, setNearbyRadius] = useState<number | null>(null);
  const [horizontal, setHorizontal] = useState(false);
  const [scale, setScale] = useState(1);
  const [activeDiffPath, setActiveDiffPath] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingVaultAction | null>(null);
  const [notice, setNotice] = useState<string>("");

  const updateSnapshot = (updater: (prev: GitGraphSnapshot) => GitGraphSnapshot) => {
    setSnapshotState((prev) => {
      const next = updater(prev);
      cachedSnapshot = next;
      return next;
    });
  };

  const appendLedger = (entry: GitOperationRecord) => {
    setLedgerState((prev) => {
      const next = [entry, ...prev];
      cachedLedger = next;
      return next;
    });
  };

  const matchingShas = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return new Set(snapshot.nodes.map((n) => n.sha));
    return new Set(
      snapshot.nodes
        .filter((n) =>
          `${n.subject} ${n.authorName} ${n.sha} ${n.refs.join(" ")}`.toLowerCase().includes(q),
        )
        .map((n) => n.sha),
    );
  }, [snapshot.nodes, query]);

  const scopedCommits = useMemo(
    () =>
      nearbyRadius && !query && !comparing
        ? nearbySaveHistory(snapshot.nodes, selectedSha, nearbyRadius)
        : snapshot.nodes,
    [snapshot.nodes, nearbyRadius, query, comparing, selectedSha],
  );

  const projection = useMemo(() => {
    const childrenCount = new Map<string, number>();
    for (const n of snapshot.nodes) {
      for (const p of n.parents) {
        childrenCount.set(p, (childrenCount.get(p) ?? 0) + 1);
      }
    }
    const junctions = snapshot.nodes
      .filter((n) => n.parents.length !== 1 || (childrenCount.get(n.sha) ?? 0) !== 1)
      .map((n) => n.sha);
    const branchTips = snapshot.branches.map((b) => b.headSha);
    const tagged = snapshot.nodes.filter((n) => n.refs.length > 0).map((n) => n.sha);

    return projectSaveHistory(scopedCommits, {
      compact,
      expandedGroups,
      anchors: [snapshot.headSha, focusBranchSha, ...branchTips, ...tagged, ...junctions].filter(
        Boolean,
      ),
      reveal: [selectedSha, ...comparePair, ...(query.trim() ? matchingShas : [])],
    });
  }, [
    scopedCommits,
    snapshot,
    compact,
    expandedGroups,
    focusBranchSha,
    selectedSha,
    comparePair,
    query,
    matchingShas,
  ]);

  const layout = useMemo(
    () => layoutSaveHistory(projection.nodes, snapshot.headSha, horizontal),
    [projection.nodes, snapshot.headSha, horizontal],
  );

  const lineageShas = useMemo(
    () => collectAncestors(focusBranchSha || selectedSha, snapshot.nodes),
    [focusBranchSha, selectedSha, snapshot.nodes],
  );

  const selectNode = (sha: string, withShift = false) => {
    setSelectedSha(sha);
    setActiveDiffPath(null);
    setPendingAction(null);
    if (comparing || withShift) {
      setComparing(true);
      setComparePair((prev) =>
        withShift && !comparing && selectedSha && selectedSha !== sha
          ? [selectedSha, sha]
          : prev.length === 1 && prev[0] !== sha
            ? [prev[0], sha]
            : [sha],
      );
    }
  };

  const expandFoldGroup = (group: string) => {
    setExpandedGroups((prev) => new Set([...prev, group]));
  };

  const resetFolds = () => setExpandedGroups(new Set());

  const adjustZoom = (delta: number) => {
    setScale((s) => Math.max(0.55, Math.min(1.45, Math.round((s + delta) * 100) / 100)));
  };

  const toggleDirtyGuardDemo = () => {
    updateSnapshot((prev) => {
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

  const confirmPendingAction = (inputName?: string) => {
    if (!pendingAction) return;
    const nowTime = new Date().toTimeString().slice(0, 8);
    const opId = `op-${Date.now().toString(36).slice(-4)}`;

    if (pendingAction.kind === "create-worktree") {
      const cleanName = (inputName || pendingAction.defaultName).trim();
      const wtPath = `F:\\hlhaya_porta-worktrees\\${cleanName}`;
      updateSnapshot((prev) => ({
        ...prev,
        branches: [
          ...prev.branches,
          {
            name: `trial/${cleanName}`,
            kind: "experiment",
            headSha: pendingAction.targetSha,
            isCurrent: false,
            worktreePath: wtPath,
          },
        ],
      }));
      appendLedger({
        id: opId,
        action: "create-worktree",
        summary: `从 ${pendingAction.targetSha.slice(0, 7)} 创建独立试验工作树 ${wtPath}`,
        beforeBranch: snapshot.currentBranch,
        beforeHead: snapshot.headSha,
        afterBranch: snapshot.currentBranch,
        afterHead: snapshot.headSha,
        worktreePath: wtPath,
        createdAt: nowTime,
      });
      setNotice(`已就绪独立试验目录 ${wtPath}，主仓当前工作文件未受影响。`);
    } else if (pendingAction.kind === "create-branch") {
      const branchName = (inputName || pendingAction.defaultName).trim();
      updateSnapshot((prev) => ({
        ...prev,
        branches: [
          ...prev.branches,
          { name: branchName, kind: "experiment", headSha: pendingAction.targetSha, isCurrent: false },
        ],
        nodes: prev.nodes.map((n) =>
          n.sha === pendingAction.targetSha ? { ...n, refs: [...n.refs, branchName] } : n,
        ),
      }));
      appendLedger({
        id: opId,
        action: "create-branch",
        summary: `在存档 ${pendingAction.targetSha.slice(0, 7)} 新建分支 ${branchName}`,
        beforeBranch: snapshot.currentBranch,
        beforeHead: snapshot.headSha,
        afterBranch: snapshot.currentBranch,
        afterHead: snapshot.headSha,
        createdAt: nowTime,
      });
      setNotice(`已在 ${pendingAction.targetSha.slice(0, 7)} 创建分支 ${branchName}（未切换当前工作文件）。`);
    } else if (pendingAction.kind === "switch-branch") {
      if (snapshot.guard.blocksBranchCheckoutOrReset) return;
      updateSnapshot((prev) => ({
        ...prev,
        currentBranch: pendingAction.branchName,
        headSha: pendingAction.targetSha,
        guard: { ...prev.guard, observedHeadSha: pendingAction.targetSha },
        branches: prev.branches.map((b) => ({ ...b, isCurrent: b.name === pendingAction.branchName })),
        nodes: prev.nodes.map((n) => ({ ...n, isHead: n.sha === pendingAction.targetSha })),
      }));
      setSelectedSha(pendingAction.targetSha);
      appendLedger({
        id: opId,
        action: "switch-branch",
        summary: `切换工作分支至 ${pendingAction.branchName}`,
        beforeBranch: snapshot.currentBranch,
        beforeHead: snapshot.headSha,
        afterBranch: pendingAction.branchName,
        afterHead: pendingAction.targetSha,
        createdAt: nowTime,
      });
      setNotice(`已切换当前分支至 ${pendingAction.branchName} (${pendingAction.targetSha.slice(0, 7)})。`);
    } else if (pendingAction.kind === "restore-save") {
      if (snapshot.guard.blocksBranchCheckoutOrReset) return;
      const newSha = `r${Math.random().toString(16).slice(2, 8)}`;
      const target = snapshot.nodes.find((n) => n.sha === pendingAction.targetSha);
      const restoreNode = {
        sha: newSha,
        shortSha: newSha,
        parents: [snapshot.headSha],
        subject: `restore，repo，huifu dao cundang ${pendingAction.targetSha.slice(0, 7)}`,
        authorName: "Harly",
        authoredAt: `2026-12-03 ${nowTime.slice(0, 5)}`,
        refs: [`HEAD -> ${snapshot.currentBranch}`],
        isHead: true,
      };
      updateSnapshot((prev) => ({
        ...prev,
        headSha: newSha,
        guard: { ...prev.guard, observedHeadSha: newSha },
        branches: prev.branches.map((b) =>
          b.name === prev.currentBranch ? { ...b, headSha: newSha } : b,
        ),
        nodes: [
          restoreNode,
          ...prev.nodes.map((n) => ({
            ...n,
            isHead: false,
            refs: n.refs.filter((r) => !r.startsWith("HEAD ->")),
          })),
        ],
      }));
      const nextDetail: RichCommitDetail = {
        sha: newSha,
        body: `保留全部中间历史，以新提交方式将内容恢复至存档 ${pendingAction.targetSha}（${target?.subject ?? ""}）。恢复前位置已记入操作账本（${snapshot.headSha}）。`,
        files: [
          {
            path: "RESTORE_SUMMARY",
            status: "modified",
            additions: 1,
            deletions: 1,
            hunks: [
              `@@ -1 +1 @@`,
              `-HEAD_SNAPSHOT=${snapshot.headSha}`,
              `+RESTORED_FROM=${pendingAction.targetSha}`,
            ],
          },
        ],
      };
      setDetailsState((prev) => {
        const next = { ...prev, [newSha]: nextDetail };
        cachedDetails = next;
        return next;
      });
      setSelectedSha(newSha);
      appendLedger({
        id: opId,
        action: "restore-save",
        summary: `保留历史恢复到存档 ${pendingAction.targetSha.slice(0, 7)}，生成新提交 ${newSha}`,
        beforeBranch: snapshot.currentBranch,
        beforeHead: snapshot.headSha,
        afterBranch: snapshot.currentBranch,
        afterHead: newSha,
        createdAt: nowTime,
      });
      setNotice(`已生成新提交 ${newSha} 恢复至目标存档，原历史链完整保留。`);
    }
    setPendingAction(null);
  };

  const selectedNode = snapshot.nodes.find((n) => n.sha === selectedSha) ?? snapshot.nodes[0];
  const currentDetail = details[selectedNode.sha];

  const displayedFiles: FileDiffPatch[] = useMemo(() => {
    if (comparing && comparePair.length === 2) {
      const a = details[comparePair[0]]?.files ?? [];
      const b = details[comparePair[1]]?.files ?? [];
      const merged = [...b, ...a];
      return merged.length > 0
        ? merged
        : [
            {
              path: "packages/contracts/src/index.ts",
              status: "modified",
              additions: 6,
              deletions: 2,
              hunks: [
                `@@ -1,4 +1,8 @@ (${comparePair[0].slice(0, 7)} -> ${comparePair[1].slice(0, 7)})`,
                "+export * from './security.js';",
                "+export * from './memory.js';",
                " export * from './relay.js';",
              ],
            },
          ];
    }
    return currentDetail?.files ?? [
      {
        path: "docs/handoff.md",
        status: "modified",
        additions: 4,
        deletions: 2,
        hunks: [
          `@@ -1,3 +1,5 @@ (${selectedNode.shortSha})`,
          `-上一阶段快照记录`,
          `+本存档点 (${selectedNode.subject}) 更新后的任务状态与校验指纹`,
        ],
      },
    ];
  }, [comparing, comparePair, details, currentDetail, selectedNode]);

  return {
    snapshot,
    selectedSha,
    selectedNode,
    currentDetail,
    displayedFiles,
    activeDiffPath,
    setActiveDiffPath,
    comparing,
    setComparing,
    comparePair,
    setComparePair,
    query,
    setQuery,
    matchingShas,
    focusBranchSha,
    setFocusBranchSha,
    compact,
    setCompact,
    expandedGroups,
    expandFoldGroup,
    resetFolds,
    foldedGroupCount: projection.foldedGroupCount,
    nearbyRadius,
    setNearbyRadius,
    horizontal,
    setHorizontal,
    scale,
    adjustZoom,
    setScale,
    layout,
    lineageShas,
    selectNode,
    toggleDirtyGuardDemo,
    pendingAction,
    setPendingAction,
    confirmPendingAction,
    ledger,
    notice,
    setNotice,
  };
}
