/**
 * Gitviz 完整投影与 DAG 布局引擎（TypeScript 升级版）
 * 融合并增强 F:\gitviz\src\version-tree\{layout,projection,viewport}.js：
 * 支持多父节点合并边、连续线性存档自动折叠与展开、节点前后 N 步邻域聚焦、横/竖双方向投影。
 */

import type { GitSaveNode } from "@hlhaya-porta/contracts";

export interface ProjectedSaveNode extends GitSaveNode {
  folded?: boolean;
  foldGroup?: string;
  foldMembers?: string[];
}

export interface PositionedSaveNode extends ProjectedSaveNode {
  lane: number;
  level: number;
  x: number;
  y: number;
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

export function collectAncestors(sha: string | undefined, commits: GitSaveNode[]): Set<string> {
  if (!sha) return new Set(commits.map((c) => c.sha));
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

export function nearbySaveHistory(
  commits: GitSaveNode[],
  centerSha: string | null,
  radius: number,
): GitSaveNode[] {
  if (!centerSha) return commits;
  const byId = new Map(commits.map((n) => [n.sha, n]));
  if (!byId.has(centerSha)) return commits;

  const children = new Map<string, string[]>();
  for (const node of commits) {
    for (const parent of node.parents) {
      const list = children.get(parent) ?? [];
      list.push(node.sha);
      children.set(parent, list);
    }
  }

  const found = new Set<string>([centerSha]);
  const queue: Array<[string, number]> = [[centerSha, 0]];
  for (let i = 0; i < queue.length; i++) {
    const [sha, depth] = queue[i];
    if (depth >= radius) continue;
    const neighbors = [...(byId.get(sha)?.parents ?? []), ...(children.get(sha) ?? [])];
    for (const next of neighbors) {
      if (byId.has(next) && !found.has(next)) {
        found.add(next);
        queue.push([next, depth + 1]);
      }
    }
  }
  return commits.filter((n) => found.has(n.sha));
}

export function projectSaveHistory(
  commits: GitSaveNode[],
  options: {
    compact: boolean;
    expandedGroups: Set<string>;
    anchors: Iterable<string>;
    reveal: Iterable<string>;
  },
): { nodes: ProjectedSaveNode[]; foldedGroupCount: number } {
  const byId = new Map(commits.map((n) => [n.sha, n]));
  const children = new Map<string, string[]>(commits.map((n) => [n.sha, []]));
  for (const node of commits) {
    for (const parent of new Set(node.parents)) {
      children.get(parent)?.push(node.sha);
    }
  }

  const fixed = new Set(options.anchors);
  const shown = new Set(options.reveal);
  const eligible = (node: GitSaveNode | undefined): node is GitSaveNode =>
    Boolean(
      node &&
        !fixed.has(node.sha) &&
        node.parents.length === 1 &&
        byId.has(node.parents[0]) &&
        (children.get(node.sha)?.length ?? 0) === 1,
    );

  const visited = new Set<string>();
  const representative = new Map<string, string>();
  const replacement = new Map<string, ProjectedSaveNode>();
  let foldedGroupCount = 0;

  const foldSegment = (members: GitSaveNode[], group: string) => {
    if (members.length < 3) return;
    const newest = members[0];
    const oldest = members[members.length - 1];
    const foldSha = `fold:${newest.sha}:${oldest.sha}`;
    const agg: ProjectedSaveNode = {
      ...newest,
      sha: foldSha,
      shortSha: `${newest.shortSha}..${oldest.shortSha}`,
      parents: oldest.parents,
      subject: `已折叠 ${members.length} 个连续存档`,
      folded: true,
      foldGroup: group,
      foldMembers: members.map((m) => m.sha),
    };
    foldedGroupCount += 1;
    replacement.set(newest.sha, agg);
    for (const m of members) representative.set(m.sha, foldSha);
  };

  if (options.compact) {
    for (const node of commits) {
      if (!eligible(node) || visited.has(node.sha)) continue;
      let first = node;
      const climbing = new Set<string>();
      while (true) {
        const childSha = children.get(first.sha)?.[0];
        const childNode = childSha ? byId.get(childSha) : undefined;
        if (!eligible(childNode) || climbing.has(first.sha)) break;
        climbing.add(first.sha);
        first = childNode;
      }

      const chain: GitSaveNode[] = [];
      for (
        let cur: GitSaveNode | undefined = first;
        eligible(cur) && !visited.has(cur.sha);
        cur = byId.get(cur.parents[0])
      ) {
        visited.add(cur.sha);
        chain.push(cur);
      }

      if (chain.length < 3) continue;
      const group = `${chain[0].sha}:${chain[chain.length - 1].sha}`;
      if (options.expandedGroups.has(group)) continue;

      let segment: GitSaveNode[] = [];
      for (const cur of chain) {
        if (shown.has(cur.sha)) {
          foldSegment(segment, group);
          segment = [];
        } else {
          segment.push(cur);
        }
      }
      foldSegment(segment, group);
    }
  }

  const projected: ProjectedSaveNode[] = [];
  for (const node of commits) {
    if (representative.has(node.sha) && !replacement.has(node.sha)) continue;
    const displayed = replacement.get(node.sha) ?? node;
    projected.push({
      ...displayed,
      parents: displayed.parents.map((p) => representative.get(p) ?? p),
    });
  }

  return { nodes: projected, foldedGroupCount };
}

export function layoutSaveHistory(
  commits: ProjectedSaveNode[],
  preferredSha: string | undefined,
  horizontal = false,
): SaveGraphLayout {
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

  const queue: ProjectedSaveNode[] = [];
  const before = (a: ProjectedSaveNode, b: ProjectedSaveNode) =>
    Number(spine.has(b.sha)) - Number(spine.has(a.sha)) ||
    (order.get(a.sha) ?? 0) - (order.get(b.sha) ?? 0);

  const push = (commit: ProjectedSaveNode) => {
    let i = queue.push(commit) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (before(queue[p], commit) <= 0) break;
      queue[i] = queue[p];
      i = p;
    }
    queue[i] = commit;
  };

  const pop = (): ProjectedSaveNode => {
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

  const sorted: ProjectedSaveNode[] = [];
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
    laneLevels[lane] = level + (commit.parents.some((p) => !byId.has(p)) ? 1 : 0);

    const x = horizontal ? 40 + level * 232 : 40 + lane * 232;
    const y = horizontal ? 36 + lane * 108 : 36 + level * 108;

    nodes.push({ ...commit, lane, level, x, y });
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
    width: nodes.reduce((max, n) => Math.max(max, n.x + 236), 540),
    height: nodes.reduce((max, n) => Math.max(max, n.y + 128), 320),
  };
}
