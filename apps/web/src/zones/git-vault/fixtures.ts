import type { GitChangedFile, GitGraphSnapshot } from "@hlhaya-porta/contracts";

export interface FileDiffPatch extends GitChangedFile {
  hunks: string[];
}

export interface RichCommitDetail {
  sha: string;
  body: string;
  /** 关联产生该提交的 Agent 会话 ID（点击可跨区跳回对话复盘） */
  linkedSessionId?: string;
  files: FileDiffPatch[];
}

export interface GitOperationRecord {
  id: string;
  action: "create-worktree" | "create-branch" | "switch-branch" | "restore-save";
  summary: string;
  beforeBranch: string;
  beforeHead: string;
  afterBranch: string;
  afterHead: string;
  worktreePath?: string;
  createdAt: string;
}

export const INITIAL_VAULT_SNAPSHOT: GitGraphSnapshot = {
  repoRoot: "D:\\AAA PROJECT\\hlhaya_porta",
  revision: "rev-d8eb42d",
  currentBranch: "main",
  headSha: "d8eb42d",
  hasMore: false,
  guard: {
    observedHeadSha: "d8eb42d",
    isClean: true,
    stagedCount: 0,
    unstagedCount: 0,
    untrackedCount: 0,
    blocksBranchCheckoutOrReset: false,
  },
  branches: [
    {
      name: "main",
      kind: "main",
      headSha: "d8eb42d",
      isCurrent: true,
      worktreePath: "D:\\AAA PROJECT\\hlhaya_porta",
    },
    {
      name: "feat/phase1-relay-core",
      kind: "experiment",
      headSha: "a71b902",
      isCurrent: false,
      worktreePath: "F:\\hlhaya_porta-worktrees\\feat-phase1-relay-core",
    },
    {
      name: "feat/phase1-web-ui",
      kind: "experiment",
      headSha: "bc46f5b",
      isCurrent: false,
      worktreePath: "F:\\hlhaya_porta-worktrees\\feat-phase1-web-ui",
    },
  ],
  nodes: [
    {
      sha: "bc46f5b",
      shortSha: "bc46f5b",
      parents: ["d8eb42d"],
      subject: "feat，web，shixian zhongduan sanmo zhuti gongzuotai",
      authorName: "Harly",
      authoredAt: "2026-12-03 08:53",
      refs: ["feat/phase1-web-ui"],
      isHead: false,
    },
    {
      sha: "a71b902",
      shortSha: "a71b902",
      parents: ["d8eb42d", "91c4e10"],
      subject: "feat，relay，hebing sse liushi yu rongduan jiaju",
      authorName: "Harly",
      authoredAt: "2026-12-03 08:49",
      refs: ["feat/phase1-relay-core"],
      isHead: false,
    },
    {
      sha: "d8eb42d",
      shortSha: "d8eb42d",
      parents: ["c81c1c1"],
      subject: "docs，roles，tiaozheng astra wei jishu zhufuzeren",
      authorName: "Harly",
      authoredAt: "2026-12-03 08:29",
      refs: ["HEAD -> main"],
      isHead: true,
    },
    {
      sha: "91c4e10",
      shortSha: "91c4e10",
      parents: ["c81c1c1"],
      subject: "test，relay，tianjia banjie gongju canshu duanliu jiaju",
      authorName: "Harly",
      authoredAt: "2026-12-03 08:36",
      refs: [],
      isHead: false,
    },
    {
      sha: "c81c1c1",
      shortSha: "c81c1c1",
      parents: ["0fd9f77"],
      subject: "feat，contracts，xiuding 001 xieyi rongduan mideng",
      authorName: "Harly",
      authoredAt: "2026-12-03 08:25",
      refs: [],
      isHead: false,
    },
    {
      sha: "0fd9f77",
      shortSha: "0fd9f77",
      parents: ["142df4b"],
      subject: "feat，contracts，buqi huilu anquan yu lanjiazai",
      authorName: "Harly",
      authoredAt: "2026-12-03 08:09",
      refs: [],
      isHead: false,
    },
    {
      sha: "142df4b",
      shortSha: "142df4b",
      parents: ["9ab9804"],
      subject: "feat，arch，dinggao liuda fenqu yu kaiyuan fuyong",
      authorName: "Harly",
      authoredAt: "2026-12-03 07:54",
      refs: [],
      isHead: false,
    },
    {
      sha: "9ab9804",
      shortSha: "9ab9804",
      parents: ["525381f"],
      subject: "docs，init，buqi kaigong anquan jiancha yu renwuka",
      authorName: "Harly",
      authoredAt: "2026-12-03 07:45",
      refs: [],
      isHead: false,
    },
    {
      sha: "525381f",
      shortSha: "525381f",
      parents: ["0b0b35e"],
      subject: "chore，repo，duibiao jiedan biaozhun yu aoci",
      authorName: "Harly",
      authoredAt: "2026-12-03 07:42",
      refs: ["tag: v0.1.0"],
      isHead: false,
    },
    {
      sha: "0b0b35e",
      shortSha: "0b0b35e",
      parents: [],
      subject: "chore: 初始化 hlhaya_porta 仓库骨架与核心契约",
      authorName: "Harly",
      authoredAt: "2026-12-03 07:39",
      refs: [],
      isHead: false,
    },
  ],
};

export const INITIAL_COMMIT_DETAILS: Record<string, RichCommitDetail> = {
  d8eb42d: {
    sha: "d8eb42d",
    linkedSessionId: "sess-root",
    body: "正式升级为双主责对等协作：Astra 主导共享契约、架构与后端主线，界面侧独立负责 apps/web 六大分区。",
    files: [
      {
        path: "AGENTS.md",
        status: "modified",
        additions: 11,
        deletions: 10,
        hunks: [
          "@@ -20,7 +20,8 @@",
          "-| 设计负责人 | 方向与重大决策、架构与共享契约 | docs/roles/design.md |",
          "-| 工程负责人 | 后端引擎、中转网关、测试 | docs/roles/engineering.md |",
          "+| 架构与工程主负责人 | 主导系统架构、packages/contracts 与全部服务端包 | docs/roles/engineering.md |",
          "+| 产品体验与界面负责人 | 负责 apps/web 六大分区视觉交互与里程碑交叉验收 | docs/roles/design.md |",
        ],
      },
      {
        path: "docs/specs/001-phase1-relay-and-core-daemon.md",
        status: "modified",
        additions: 9,
        deletions: 9,
        hunks: [
          "@@ -23,6 +23,6 @@",
          "- - 禁止修改源码：packages/contracts/src/**",
          "+ - 主责可新建与修改：packages/contracts/**（无需停等代改）",
        ],
      },
    ],
  },
  c81c1c1: {
    sha: "c81c1c1",
    linkedSessionId: "sess-ext-codex",
    body: "合入 5 项 P0 协议修订：POST /turns 同步事务占座、单活动 RunRecord 幂等、output_started 首有效语义分片边界与 ProviderOpaqueMeta.channelId 同协议换站隔离。",
    files: [
      {
        path: "packages/contracts/src/relay.ts",
        status: "modified",
        additions: 142,
        deletions: 48,
        hunks: [
          "@@ -61,6 +68,11 @@ export interface ProviderOpaqueMeta {",
          "+  channelId: string;",
          "   protocol: RelayProtocol;",
          "+  upstreamScope?: string;",
          "   signature?: string;",
          "   encryptedContent?: string;",
          " }",
          "@@ -114,5 +149,12 @@ export type RelayStreamEvent =",
          "+  | { type: 'output_started'; channelId: string; attempt: number; firstSignal: SemanticStartSignal; ttftMs: number }",
          "+  | { type: 'channel_failover'; fromChannelId: string; toChannelId: string; preOutput: true }",
        ],
      },
      {
        path: "packages/contracts/src/session.ts",
        status: "modified",
        additions: 128,
        deletions: 36,
        hunks: [
          "@@ -42,4 +48,16 @@ export interface RunRecord {",
          "+  runId: string;",
          "+  sessionId: string;",
          "+  clientTurnId: string;",
          "+  status: Exclude<RunStatus, 'idle'>;",
          "+  lastEventSequence: number;",
          "+}",
        ],
      },
    ],
  },
  bc46f5b: {
    sha: "bc46f5b",
    linkedSessionId: "sess-fork-ui",
    body: "在隔离工作树落盘三模终端主题系统与六大分区无跨区直连壳层。",
    files: [
      {
        path: "apps/web/src/theme/tokens.ts",
        status: "added",
        additions: 255,
        deletions: 0,
        hunks: [
          "@@ -0,0 +1,8 @@",
          "+export type TerminalThemeMode = 'night' | 'day' | 'custom';",
          "+export const HLHAYA_NIGHT_PALETTE: TerminalPalette = { bg: '#000000', fg: '#00ff9c', ... };",
          "+export const HLHAYA_DAY_PALETTE: TerminalPalette = { bg: '#f5f2e9', fg: '#00703f', ... };",
        ],
      },
    ],
  },
};

export const INITIAL_OPERATION_LEDGER: GitOperationRecord[] = [
  {
    id: "op-02",
    action: "create-worktree",
    summary: "从 main (d8eb42d) 创建前端隔离工作树 feat/phase1-web-ui",
    beforeBranch: "main",
    beforeHead: "d8eb42d",
    afterBranch: "main",
    afterHead: "d8eb42d",
    worktreePath: "F:\\hlhaya_porta-worktrees\\feat-phase1-web-ui",
    createdAt: "08:36:15",
  },
  {
    id: "op-01",
    action: "create-worktree",
    summary: "从 main (d8eb42d) 创建后端工作树 feat/phase1-relay-core",
    beforeBranch: "main",
    beforeHead: "d8eb42d",
    afterBranch: "main",
    afterHead: "d8eb42d",
    worktreePath: "F:\\hlhaya_porta-worktrees\\feat-phase1-relay-core",
    createdAt: "08:31:02",
  },
];
