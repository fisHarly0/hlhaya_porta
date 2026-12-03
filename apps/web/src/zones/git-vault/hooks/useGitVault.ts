import { useCallback, useEffect, useMemo, useState } from "react";
import type { GitGraphSnapshot } from "@hlhaya-porta/contracts";
import { portaClient, type DaemonConnectionConfig } from "../../../shared/daemon-client";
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
import {
  applyMockVaultAction,
  mapRemoteDetail,
  type PendingVaultAction,
} from "./vaultMutations";

export type { PendingVaultAction };

let cachedSnapshot: GitGraphSnapshot = INITIAL_VAULT_SNAPSHOT;
let cachedDetails: Record<string, RichCommitDetail> = INITIAL_COMMIT_DETAILS;
let cachedLedger: GitOperationRecord[] = INITIAL_OPERATION_LEDGER;

const emptySnapshot: GitGraphSnapshot = {repoRoot:"",revision:"",currentBranch:"",headSha:"",nodes:[],branches:[],hasMore:false,
guard:{observedHeadSha:"",isClean:true,stagedCount:0,unstagedCount:0,untrackedCount:0,blocksBranchCheckoutOrReset:false}};

export function useGitVault(
  conn: DaemonConnectionConfig,
  activeSessionId?: string,
  focusSha?: string,
) {
  const [snapshot, setSnapshotState] = useState<GitGraphSnapshot>(() => conn.mode === "mock" ? cachedSnapshot : emptySnapshot);
  const [details, setDetailsState] = useState<Record<string, RichCommitDetail>>(() => conn.mode === "mock" ? cachedDetails : {});
  const [ledger, setLedgerState] = useState<GitOperationRecord[]>(() => conn.mode === "mock" ? cachedLedger : []);

  const [selectedSha, setSelectedSha] = useState<string>(focusSha ?? (conn.mode === "mock" ? cachedSnapshot.headSha : ""));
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
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [notice, setNotice] = useState<string>("");

  const updateSnapshot = (updater: (prev: GitGraphSnapshot) => GitGraphSnapshot) => {
    setSnapshotState((prev) => {
      const next = updater(prev);
      if(conn.mode === "mock") cachedSnapshot = next;
      return next;
    });
  };

  useEffect(() => {
    if (!focusSha) return;
    const matched = snapshot.nodes.find(
      (n) => n.sha === focusSha || n.shortSha === focusSha || n.sha.startsWith(focusSha),
    );
    if (matched) setSelectedSha(matched.sha);
  }, [focusSha, snapshot.nodes]);

  const refreshRemoteHistory = useCallback(
    async (cursor?: string) => {
      if (conn.mode === "mock" || !activeSessionId) return;
      setLoadingHistory(true);
      try {
        const page = await portaClient.fetchGitHistory(conn, activeSessionId, {
          limit: 50,
          cursor,
        });
        if (!cursor) {
          setSnapshotState(page);

          if (page.nodes.length > 0) setSelectedSha(page.headSha || page.nodes[0].sha);
        } else {
          updateSnapshot((prev) => {
            const seen = new Set(prev.nodes.map((n) => n.sha));
            const appended = page.nodes.filter((n) => !seen.has(n.sha));
            return { ...page, nodes: [...prev.nodes, ...appended] };
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (cursor && msg.includes("STALE_CURSOR")) {
          setNotice("仓库 HEAD 已演进导致分页游标过期，已自动重拉最新历史首页。");
          await refreshRemoteHistory(undefined);
          return;
        }
        setNotice(`只读 Git 历史同步提示：${msg}`);
      } finally {
        setLoadingHistory(false);
      }
    },
    [conn, activeSessionId],
  );

  useEffect(() => {
    if (conn.mode === "mock") return;
    void refreshRemoteHistory(undefined);
  }, [conn.mode, conn.baseUrl, activeSessionId, refreshRemoteHistory]);

  useEffect(() => {
    if (conn.mode === "mock" || !activeSessionId) return;
    const targets = [selectedSha, ...comparePair].filter(
      (sha) => sha && sha.length >= 40 && !details[sha],
    );
    if (targets.length === 0) return;
    let cancelled = false;
    void (async () => {
      for (const sha of targets) {
        try {
          const remote = await portaClient.fetchGitCommit(conn, activeSessionId, sha);
          if (cancelled) return;
          const mapped = mapRemoteDetail(remote);
          setDetailsState((prev) => {
            const next = { ...prev, [sha]: mapped };

            return next;
          });
        } catch {
          // 忽略未命中提交详情
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [conn, activeSessionId, selectedSha, comparePair, details]);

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
    if (conn.mode !== "mock") {
      void refreshRemoteHistory(undefined);
      return;
    }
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
    if (conn.mode !== "mock") {
      setPendingAction(null);
      setNotice(
        "Phase 1 Core Git 通道当前执行严格只读边界（提交历史与详情已实时连通；分支/工作树/恢复写动作留待受控写网关开放）。",
      );
      return;
    }
    const outcome = applyMockVaultAction(snapshot, pendingAction, inputName);
    if (outcome) {
      setSnapshotState(outcome.nextSnapshot);
      cachedSnapshot = outcome.nextSnapshot;
      if (outcome.addedDetail) {
        setDetailsState((prev) => {
          const next = { ...prev, [outcome.addedDetail!.sha]: outcome.addedDetail! };
          cachedDetails = next;
          return next;
        });
      }
      if (outcome.ledgerEntry) {
        setLedgerState((prev) => {
          const next = [outcome.ledgerEntry!, ...prev];
          cachedLedger = next;
          return next;
        });
      }
      if (outcome.nextSelectedSha) setSelectedSha(outcome.nextSelectedSha);
      setNotice(outcome.notice);
    }
    setPendingAction(null);
  };

  const selectedNode = snapshot.nodes.find((n) => n.sha === selectedSha) ?? snapshot.nodes[0];
  const currentDetail = selectedNode ? details[selectedNode.sha] : undefined;

  const displayedFiles: FileDiffPatch[] = useMemo(() => {
    if (!selectedNode) return [];
    if(conn.mode !== "mock") return comparing ? [] : currentDetail?.files ?? [];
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
    return (
      currentDetail?.files ?? [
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
      ]
    );
  }, [conn.mode, comparing, comparePair, details, currentDetail, selectedNode]);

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
    loadingHistory,
    refreshRemoteHistory,
    loadMoreHistory: () =>
      snapshot.nextCursor ? refreshRemoteHistory(snapshot.nextCursor) : Promise.resolve(),
    pendingAction,
    setPendingAction,
    confirmPendingAction,
    ledger,
    notice,
    setNotice,
  };
}
