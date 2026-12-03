/**
 * Git 存档树 DAG 布局与连续节点折叠投影算法
 * 移植自自有项目 F:\gitviz\src\version-tree\layout.js 与 projection.js（MIT License, Copyright (c) 2026 Harly）
 * 已适配 @hlhaya-porta/contracts 中的 GitSaveNode (sha / parents)。
 */

import type { GitSaveNode } from "@hlhaya-porta/contracts";

export interface PositionedSaveNode extends GitSaveNode {
  lane: number;
  level: number;
  x: number;
  y: number;
  foldedCount?: number;
}

export interface SaveGraphEdge {
  from: string;
  to: string;
  merge: boolean;
  missing: boolean;
}

export interface SaveGraphLayout {
  nodes: PositionedSaveNode[];
  edges: SaveGraphEdge[];
  width: number;
  height: number;
}

export function layoutSaveHistory(commits: GitSaveNode[], preferredSha?: string): SaveGraphLayout {
  if (commits.length === 0) {
    return { nodes: [], edges: [], width: 520, height: 280 };
  }

  const byId = new Map(commits.map((c) => [c.sha, c]));
  const order = new Map(commits.map((c, idx) => [c.sha, idx]));
  const spine = new Set<string>();

  for (
    let sha = preferredSha;
    sha && byId.has(sha) && !spine.has(sha);
    sha = byId.get(sha)?.parents[0]
  ) {
    spine.add(sha);
  }

  const childCounts = new Map(commits.map((c) => [c.sha, 0]));
  for (const commit of commits) {
    for (const parent of new Set(commit.parents)) {
      if (byId.has(parent)) {
        childCounts.set(parent, (childCounts.get(parent) ?? 0) + 1);
      }
    }
  }

  const queue: GitSaveNode[] = [];
  const before = (a: GitSaveNode, b: GitSaveNode) =>
    Number(spine.has(b.sha)) - Number(spine.has(a.sha)) ||
    (order.get(a.sha) ?? 0) - (order.get(b.sha) ?? 0);

  const push = (commit: GitSaveNode) => {
    let i = queue.push(commit) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (before(queue[p], commit) <= 0) break;
      queue[i] = queue[p];
      i = p;
    }
    queue[i] = commit;
  };

  const pop = (): GitSaveNode => {
    const first = queue[0];
    const last = queue.pop()!;
    if (queue.length > 0) {
      let i = 0;
      while (i * 2 + 1 < queue.length) {
        let next = i * 2 + 1;
        if (next + 1 < queue.length && before(queue[next + 1], queue[next]) < 0) next++;
        if (before(last, queue[next]) <= 0) break;
        queue[i] = queue[next];
        i = next;
      }
      queue[i] = last;
    }
    return first;
  };

  for (const commit of commits) {
    if (childCounts.get(commit.sha) === 0) push(commit);
  }

  const sorted: GitSaveNode[] = [];
  while (queue.length > 0) {
    const commit = pop();
    sorted.push(commit);
    for (const parent of new Set(commit.parents)) {
      if (byId.has(parent)) {
        const nextCount = (childCounts.get(parent) ?? 1) - 1;
        childCounts.set(parent, nextCount);
        if (nextCount === 0) push(byId.get(parent)!);
      }
    }
  }

  const ordered = sorted.length === commits.length ? sorted : commits;
  const lanes: Array<string | null> = [];
  const levels = new Map<string, number>();
  const laneLevels: number[] = [];
  const nodes: PositionedSaveNode[] = [];
  const edges: SaveGraphEdge[] = [];

  const vacant = () => {
    const slot = lanes.indexOf(null);
    return slot < 0 ? lanes.length : slot;
  };

  for (const commit of ordered) {
    let lane = lanes.indexOf(commit.sha);
    if (lane < 0) {
      lane = vacant();
      lanes[lane] = commit.sha;
    }
    const level = Math.max(levels.get(commit.sha) ?? 0, (laneLevels[lane] ?? -1) + 1);
    // 保留省略祖先的边界空行，避免虚线尾部误连到下方其他分支 HEAD
    laneLevels[lane] = level + (commit.parents.some((p) => !byId.has(p)) ? 1 : 0);

    nodes.push({
      ...commit,
      lane,
      level,
      x: 36 + lane * 238,
      y: 32 + level * 104,
    });
    lanes[lane] = null;

    commit.parents.forEach((parent, idx) => {
      levels.set(parent, Math.max(levels.get(parent) ?? 0, level + 1));
      if (!byId.has(parent)) {
        edges.push({ from: commit.sha, to: parent, merge: idx > 0, missing: true });
        return;
      }
      if (!lanes.includes(parent)) {
        lanes[idx === 0 && lanes[lane] === null ? lane : vacant()] = parent;
      }
      edges.push({ from: commit.sha, to: parent, merge: idx > 0, missing: false });
    });
  }

  return {
    nodes,
    edges,
    width: nodes.reduce((max, n) => Math.max(max, n.x + 240), 520),
    height: nodes.reduce((max, n) => Math.max(max, n.y + 130), 300),
  };
}

export function collectAncestors(sha: string, commits: GitSaveNode[]): Set<string> {
  const byId = new Map(commits.map((n) => [n.sha, n]));
  const found = new Set<string>();
  const stack = [sha];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur || found.has(cur)) continue;
    found.add(cur);
    for (const p of byId.get(cur)?.parents ?? []) stack.push(p);
  }
  return found;
}
