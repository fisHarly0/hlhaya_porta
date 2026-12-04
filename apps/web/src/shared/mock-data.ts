import type {
  ApprovalRequest,
  ChannelHealthState,
  ConversationTreeNode,
  RelayAttemptTelemetry,
  RelayChannelConfig,
  RelayRoutingPolicy,
  SessionDetail,
} from "@hlhaya-porta/contracts";
import type { QueueEntryView } from "./daemon-client";

export interface RelayChannelView extends RelayChannelConfig {
  health: ChannelHealthState;
  avgTtftMs?: number;
  successRateText: string;
}

export const INITIAL_RELAY_POLICY: RelayRoutingPolicy = {
  mode: "failover",
  primaryChannelId: "ch-hlhaya-main",
  failoverQueue: ["ch-hlhaya-backup", "ch-gemini-native", "ch-openai-compat"],
  retryOnStatusCodes: [429, 500, 502, 503, 504],
  maxAttempts: 3,
  circuitBreaker: {
    failureThreshold: 2,
    cooldownMs: 60000,
    halfOpenMaxCalls: 1,
  },
};

export const INITIAL_RELAY_CHANNELS: RelayChannelView[] = [
  {
    id: "ch-hlhaya-main",
    name: "hlhaya 主力中转站 (Responses)",
    protocol: "openai-responses",
    baseUrl: "https://api.hlhaya.cn/v1",
    credentialRef: "dpapi://relay/hlhaya-primary",
    enabled: true,
    priority: 1,
    supportedModels: ["gpt-5.4", "gpt-6-astra", "o4-mini"],
    parseInlineThinkTag: false,
    sanitizeToolSchema: "openai-compat",
    timeouts: { ttftTimeoutMs: 4500, idleChunkTimeoutMs: 8000, totalTimeoutMs: 90000 },
    health: "healthy",
    avgTtftMs: 410,
    successRateText: "99.4%",
  },
  {
    id: "ch-hlhaya-backup",
    name: "hlhaya Anthropic 原生专线",
    protocol: "anthropic-messages",
    baseUrl: "https://api.hlhaya.cn/anthropic",
    credentialRef: "dpapi://relay/hlhaya-claude",
    enabled: true,
    priority: 2,
    supportedModels: ["claude-opus-4-6", "claude-sonnet-4-6"],
    parseInlineThinkTag: false,
    sanitizeToolSchema: "none",
    timeouts: { ttftTimeoutMs: 5000, idleChunkTimeoutMs: 10000, totalTimeoutMs: 120000 },
    health: "healthy",
    avgTtftMs: 560,
    successRateText: "98.9%",
  },
  {
    id: "ch-gemini-native",
    name: "Gemini Native 聚合节点",
    protocol: "gemini-native",
    baseUrl: "https://api.hlhaya.cn/gemini",
    credentialRef: "dpapi://relay/hlhaya-gemini",
    enabled: true,
    priority: 3,
    supportedModels: ["gemini-3.1-pro", "gemini-3-flash"],
    parseInlineThinkTag: false,
    sanitizeToolSchema: "strict-gemini",
    timeouts: { ttftTimeoutMs: 4000, idleChunkTimeoutMs: 8000, totalTimeoutMs: 90000 },
    health: "half_open",
    avgTtftMs: 690,
    successRateText: "94.2%",
  },
  {
    id: "ch-openai-compat",
    name: "DeepSeek / 兼容站 (<think> 拆包)",
    protocol: "openai-chat",
    baseUrl: "https://compat-relay.example.com/v1",
    credentialRef: "dpapi://relay/deepseek-backup",
    enabled: true,
    priority: 4,
    supportedModels: ["deepseek-r1", "qwen3-coder"],
    parseInlineThinkTag: true,
    sanitizeToolSchema: "openai-compat",
    timeouts: { ttftTimeoutMs: 6000, idleChunkTimeoutMs: 12000, totalTimeoutMs: 120000 },
    health: "open",
    avgTtftMs: undefined,
    successRateText: "熔断冷却中 (42s)",
  },
];

export const INITIAL_TELEMETRY: RelayAttemptTelemetry[] = [
  {
    requestId: "req_9041",
    sessionId: "sess-root",
    runId: "run-02",
    attempt: 1,
    channelId: "ch-openai-compat",
    protocol: "openai-chat",
    requestedModel: "gpt-6-astra",
    upstreamModel: "deepseek-r1",
    outputStarted: false,
    status: "failed",
    httpStatus: 503,
    errorCode: "UPSTREAM_503_PRE_OUTPUT",
    latencyMs: 320,
    usage: { usageKnown: false, billingUncertain: false },
    createdAt: "2026-12-03T08:28:11+08:00",
  },
  {
    requestId: "req_9041",
    sessionId: "sess-root",
    runId: "run-02",
    attempt: 2,
    channelId: "ch-hlhaya-main",
    protocol: "openai-responses",
    requestedModel: "gpt-6-astra",
    upstreamModel: "gpt-6-astra",
    outputStarted: true,
    status: "succeeded",
    httpStatus: 200,
    latencyMs: 2840,
    ttftMs: 395,
    usage: {
      usageKnown: true,
      inputTokens: 4120,
      cachedInputTokens: 3480,
      outputTokens: 618,
      reasoningTokens: 240,
    },
    createdAt: "2026-12-03T08:28:14+08:00",
  },
];

const INITIAL_ROOT_HELD_QUEUE: QueueEntryView[] = [
  {
    id: "q-held-01",
    clientTurnId: "4c92a8e1-7b12-43d1-9c12-10498aa11b02",
    text: "继续核查 capability-bus 文件前像 SHA-256 不一致时的拒绝回滚提示",
    createdAt: "2026-12-03T08:24:12+08:00",
    sendNow: false,
    held: true,
    state: "queued",
  },
];

const INITIAL_FORK_APPROVALS: ApprovalRequest[] = [
  {
    id: "appr-diff-01",
    sessionId: "sess-fork-ui",
    runId: "run-fork-01",
    kind: "file-diff",
    title: "应用文件提案",
    summary: "apps/web/src/theme/design-tokens.css",
    payload: {
      file: "apps/web/src/theme/design-tokens.css",
      diff: [
        "@@ -24,4 +24,5 @@ :root[data-theme='day']",
        "-  --term-line: #c8c1ae;",
        "+  --term-line: #b9b19c;",
        "+  --term-focus-ring: #00703f;",
        "   --term-bright: #102018;",
      ].join("\n"),
    },
    status: "pending",
    createdAt: "2026-12-03T08:33:10+08:00",
  },
  {
    id: "appr-exec-02",
    sessionId: "sess-fork-ui",
    runId: "run-fork-01",
    kind: "shell-exec",
    title: "运行检查",
    summary: "TypeScript 严格类型校验",
    payload: {
      program: "D:\\node.js\\node.exe",
      args: ["node_modules/typescript/bin/tsc", "-p", "tsconfig.json", "--noEmit"],
      cwd: "F:\\hlhaya_porta-worktrees\\feat-phase1-web-ui\\apps\\web",
    },
    status: "pending",
    createdAt: "2026-12-03T08:33:14+08:00",
  },
];

export const INITIAL_SESSIONS: Record<string, SessionDetail> = {
  "sess-root": {
    id: "sess-root",
    title: "001 网关流式熔断与 Core 架构对齐",
    origin: "native",
    workspacePath: "D:\\AAA PROJECT\\hlhaya_porta",
    model: "gpt-6-astra",
    runStatus: "completed",
    createdAt: "2026-12-03T07:45:00+08:00",
    updatedAt: "2026-12-03T08:29:00+08:00",
    runs: [
      {
        runId: "run-01",
        sessionId: "sess-root",
        clientTurnId: "turn-init-1",
        requestHash: "sha256:88a1",
        model: "gpt-6-astra",
        userMessageId: "msg-1",
        assistantMessageId: "msg-2",
        status: "completed",
        finishReason: "stop",
        lastEventSequence: 6,
        startedAt: "2026-12-03T08:20:00+08:00",
        finishedAt: "2026-12-03T08:20:05+08:00",
      },
    ],
    compactions: [],
    queuedInputs: INITIAL_ROOT_HELD_QUEUE,
    pendingApprovals: [],
    mediaJobs: [],
    messages: [
      {
        id: "msg-1",
        ordinal: 1,
        role: "user",
        commitState: "committed",
        createdAt: "2026-12-03T08:20:00+08:00",
        parts: [
          {
            type: "text",
            text: "检查 packages/contracts/src/relay.ts，确认首字前切站与流中途断流的边界，以及同协议换站时 ProviderOpaqueMeta 的隔离规则。",
          },
        ],
      },
      {
        id: "msg-2",
        ordinal: 2,
        role: "assistant",
        commitState: "committed",
        createdAt: "2026-12-03T08:20:05+08:00",
        parts: [
          {
            type: "reasoning",
            text: "核对 output_started 事件触发时机：仅当适配器收到首个正文分片、思考摘要或原始工具参数分片时锁定本次尝试，SSE keep-alive 注释不得解除 ttftTimeoutMs。",
            providerMeta: {
              channelId: "ch-hlhaya-main",
              protocol: "openai-responses",
              itemId: "rs_99812a",
            },
          },
          {
            type: "tool_call",
            toolCallId: "call_read_relay",
            toolName: "read_workspace_file",
            toolArgsJson: '{"path":"packages/contracts/src/relay.ts","lines":"1-140"}',
          },
          {
            type: "tool_result",
            toolCallId: "call_read_relay",
            toolName: "read_workspace_file",
            toolResult: "已读取 packages/contracts/src/relay.ts:1-140（含 ProviderOpaqueMeta.channelId 与 output_started）",
          },
          {
            type: "text",
            text: "已核对完毕：\n1. 适配器发出 `output_started` 前允许按 `failoverQueue` 切站；一旦进入输出态，断流统一触发 `stream_reset` 并丢弃未闭合的工具 JSON。\n2. `ProviderOpaqueMeta` 已绑定 `channelId + protocol`，同为 Responses 的两个不同中转站切换时也会在出口克隆消息上自动剥离密文，原历史保持不变。\n关联定位：[packages/contracts/src/relay.ts:68](git-vault://d8eb42d)",
          },
        ],
      },
      {
        id: "msg-3",
        ordinal: 3,
        role: "assistant",
        commitState: "interrupted_partial",
        createdAt: "2026-12-03T08:24:10+08:00",
        parts: [
          {
            type: "text",
            text: "正在进一步推演半开探测名额并发取消时的归还时序……（模拟上游流中途断开留下的半截消息样本，未消费排队项已自动转为 held 挂起）",
          },
        ],
      },
    ],
  },
  "sess-fork-ui": {
    id: "sess-fork-ui",
    title: "↳ 分叉试验：终端白天/夜间三模主题调优",
    origin: "native",
    workspacePath: "F:\\hlhaya_porta-worktrees\\feat-phase1-web-ui",
    model: "claude-opus-4-6",
    runStatus: "waiting_approval",
    activeRunId: "run-fork-01",
    parentSessionId: "sess-root",
    forkedFromMessageId: "msg-2",
    createdAt: "2026-12-03T08:30:00+08:00",
    updatedAt: "2026-12-03T08:33:14+08:00",
    runs: [
      {
        runId: "run-fork-01",
        sessionId: "sess-fork-ui",
        clientTurnId: "turn-fork-1",
        requestHash: "sha256:92c4",
        model: "claude-opus-4-6",
        userMessageId: "msg-f1",
        assistantMessageId: "msg-2",
        status: "waiting_approval",
        lastEventSequence: 4,
        startedAt: "2026-12-03T08:33:05+08:00",
      },
    ],
    compactions: [],
    queuedInputs: [],
    pendingApprovals: INITIAL_FORK_APPROVALS,
    mediaJobs: [],
    messages: [
      {
        id: "msg-1",
        ordinal: 1,
        role: "user",
        commitState: "committed",
        createdAt: "2026-12-03T08:20:00+08:00",
        parts: [{ type: "text", text: "检查 packages/contracts/src/relay.ts，确认首字前切站与流中途断流的边界。" }],
      },
      {
        id: "msg-2",
        ordinal: 2,
        role: "assistant",
        commitState: "committed",
        createdAt: "2026-12-03T08:20:05+08:00",
        parts: [{ type: "text", text: "从父会话 ordinal <= 2 的已提交节点确定性分叉生成，已生成日间边框对比度补丁提案，等待人工审批后落盘。" }],
      },
    ],
  },
  "sess-ext-codex": {
    id: "sess-ext-codex",
    title: "[外部导入] Astra · 001 独立工程审计记录",
    origin: "codex",
    workspacePath: "F:\\hlhaya_porta-worktrees\\feat-phase1-relay-core",
    model: "gpt-6-astra",
    runStatus: "completed",
    createdAt: "2026-12-03T08:15:00+08:00",
    updatedAt: "2026-12-03T08:18:50+08:00",
    runs: [],
    compactions: [],
    queuedInputs: [],
    pendingApprovals: [],
    mediaJobs: [],
    messages: [
      {
        id: "ext-1",
        ordinal: 1,
        role: "assistant",
        commitState: "committed",
        createdAt: "2026-12-03T08:18:50+08:00",
        parts: [
          {
            type: "text",
            text: "由 cc-switch 风格外部会话适配器只读解析导入：已完成 Node v24.22.1 SQLite 3.53.4 事务回滚探针与流式 req.close 顺序实测。",
          },
        ],
      },
    ],
  },
};

export function buildTreeFromSessions(map: Record<string, SessionDetail>): ConversationTreeNode[] {
  return Object.values(map)
    .filter((s) => !s.deletedAt)
    .sort((a, b) => {
      const aPin = Boolean(a.pinnedAt);
      const bPin = Boolean(b.pinnedAt);
      if (aPin !== bPin) return bPin ? 1 : -1;
      if (a.pinnedAt && b.pinnedAt && a.pinnedAt !== b.pinnedAt) {
        return b.pinnedAt.localeCompare(a.pinnedAt);
      }
      return a.createdAt.localeCompare(b.createdAt);
    })
    .map((s) => ({
      sessionId: s.id,
      title: s.title,
      origin: s.origin,
      parentSessionId: s.parentSessionId,
      forkedFromMessageId: s.forkedFromMessageId,
      messageCount: s.messages.filter((m) => m.commitState === "committed").length,
      runStatus: s.runStatus,
      activeRunId: s.activeRunId,
      pinnedAt: s.pinnedAt,
      updatedAt: s.updatedAt,
    }));
}
