export type RelayProtocol =
  | "openai-chat"
  | "openai-responses"
  | "anthropic-messages"
  | "gemini-native";

export type RoutingMode = "failover" | "aggregation";

export type SchemaSanitizeMode = "none" | "openai-compat" | "strict-gemini";

export interface StreamingTimeoutPolicy {
  /** 首有效语义分片超时（毫秒）：仅收到 HTTP 200 头或 SSE 心跳注释不解除该计时器 */
  ttftTimeoutMs: number;
  /** 已进入输出态后，相邻有效分片最大静默间隔（毫秒） */
  idleChunkTimeoutMs: number;
  /** 覆盖整次调用全部尝试的总超时上限（毫秒） */
  totalTimeoutMs: number;
}

export interface CircuitBreakerPolicy {
  /** 连续渠道故障多少次后置为 open（用户主动取消不计故障） */
  failureThreshold: number;
  /** 熔断冷却时长（毫秒），冷却期内直接跳过该渠道 */
  cooldownMs: number;
  /** 半开探测阶段允许并发放行的最大试探请求数；试探被取消或结束必须归还名额 */
  halfOpenMaxCalls: number;
}

export type ChannelHealthState = "healthy" | "degraded" | "open" | "half_open";

/**
 * 禁止写入 extraHeaders 的凭据类请求头名（小写匹配），防止明文密钥绕过 credentialRef 混入配置或遥测日志
 */
export const FORBIDDEN_EXTRA_HEADER_NAMES = [
  "authorization",
  "proxy-authorization",
  "x-api-key",
  "x-goog-api-key",
  "api-key",
] as const;

export interface RelayChannelConfig {
  managed?: boolean;
  optionalLocalKey?: boolean;
  noKey?: boolean;
  localMagpie?: boolean;
  id: string;
  name: string;
  protocol: RelayProtocol;
  baseUrl: string;
  /** 可选通道级代理地址（支持 http/https/socks5/socks5h），优先级高于环境变量代理 */
  proxyUrl?: string;
  /** 与此渠道同源的只读余额 API，由宿主登记。 */
  balanceEndpoint?: string;
  /** 凭据保险库引用 ID，严禁在此存明文 Key */
  credentialRef: string;
  enabled: boolean;
  /** 数字越小优先级越高；仅作用于未显式排入队列时的候选排序 */
  priority: number;
  /** 模型别名映射：logicalModel -> upstreamModel */
  modelMapping?: Record<string, string>;
  /** 聚合模式下声明该渠道支持的逻辑模型列表；缺省或空数组表示不参与聚合自动匹配 */
  supportedModels?: string[];
  /** 非敏感附加头（严禁包含 FORBIDDEN_EXTRA_HEADER_NAMES） */
  extraHeaders?: Record<string, string>;
  timeouts?: StreamingTimeoutPolicy;
  /** 开启后由适配器流式剥离正文中的 <think>...</think> 为 reasoning_delta */
  parseInlineThinkTag?: boolean;
  /** 出口工具 JSON Schema 清洗与字段形态适配（如 Gemini parameters vs parametersJsonSchema） */
  sanitizeToolSchema?: SchemaSanitizeMode;
}

export interface RelayRoutingPolicy {
  mode: RoutingMode;
  primaryChannelId?: string;
  failoverQueue: string[];
  retryOnStatusCodes: number[];
  /** 整次请求最大上游尝试总次数（含首次尝试；底层 SDK 自带自动重试必须显式置 0） */
  maxAttempts: number;
  circuitBreaker: CircuitBreakerPolicy;
}

/**
 * 协议与渠道绑定的私有状态（参考 cc-switch opaque_state_rectifier）：
 * 同协议但不同中转站（如两个 Responses 渠道）也互不认可对方签发的密文或资源 ID，
 * 因此仅当 targetChannel.id === channelId && targetChannel.protocol === protocol 时允许重放；
 * 其余情况在出口构造请求副本时剥离，绝不原地篡改已落库历史消息。
 */
export interface ProviderOpaqueMeta {
  channelId: string;
  protocol: RelayProtocol;
  upstreamScope?: string;
  signature?: string;
  encryptedContent?: string;
  itemId?: string;
  raw?: Record<string, unknown>;
}

export type ChatMessagePart =
  | { type: "text"; text: string; providerMeta?: ProviderOpaqueMeta }
  | { type: "reasoning"; text: string; providerMeta?: ProviderOpaqueMeta }
  | {
      type: "tool_call";
      toolCallId: string;
      toolName: string;
      /** 必须是已闭合且通过 JSON 解析校验的对象序列化串；半截残包严禁落为 tool_call */
      toolArgsJson: string;
      providerMeta?: ProviderOpaqueMeta;
    }
  | {
      type: "tool_result";
      toolCallId: string;
      toolName: string;
      toolResult: unknown;
      isError?: boolean;
    }
  | {
      type: "image";
      sha256: string;
      mimeType: "image/png" | "image/jpeg" | "image/webp";
      bytesBase64?: string;
      byteLength?: number;
      fileName?: string;
    }
  | { type: "media_ref"; mediaAssetId: string; caption?: string };

export type MessageCommitState =
  | "committed"
  | "interrupted_partial"
  | "arena_candidate"
  | "arena_archived";

export interface ChatMessage {
  id: string;
  /** 会话内严格递增序号（从 1 开始），用于确定性排序与 Fork 截断，不依赖毫秒时间戳 */
  ordinal: number;
  role: "system" | "user" | "assistant" | "tool";
  parts: ChatMessagePart[];
  /**
   * committed：完整已提交消息，参与后续模型上下文组装与 Fork；
   * interrupted_partial：中途断流/取消留下的半截回复，仅用于 UI 展示“已中断”，发往上游模型时必须过滤排除。
   */
  commitState: MessageCommitState;
  createdAt: string;
  knowledgeCitations?: import("./knowledge.js").KnowledgeCitation[];
  swipeCount?: number;
  activeSwipeIndex?: number;
}

export interface ModelToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface RelayInvokeRequest {
  effort?: import('./switchboard.js').ReasoningEffort;
  clientAgent?: string;
  requestId: string;
  sessionId?: string;
  runId?: string;
  model: string;
  /** 字节级稳定的系统前缀，最大化命中上游前缀缓存 */
  staticSystemPrefix?: string;
  /** 动态易变上下文（后置追加） */
  dynamicContextSuffix?: string;
  messages: ChatMessage[];
  tools?: ModelToolDefinition[];
  temperature?: number;
  maxTokens?: number;
  enableReasoning?: boolean;
  enablePromptCache?: boolean;
  preferredChannelId?: string;
  /** 只尝试指定渠道。传入已解析模型时必须与冻结值对齐。 */
  strictPin?: boolean;
  pinnedUpstreamModel?: string;
}

export type ModelFinishReason =
  | "stop"
  | "tool_calls"
  | "max_tokens"
  | "content_filter"
  | "error"
  | "unknown";

export type SemanticStartSignal = "text" | "reasoning" | "tool_call_delta";

export interface RelayUsageMetrics {
  /** false 表示上游未返回用量字段，区别于真实消耗 0 token */
  usageKnown: boolean;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
  cacheCreationInputTokens?: number;
  /** 首字超时或连接中断时标记上游计费状态未知，提醒本机未收到输出不等于上游未扣费 */
  billingUncertain?: boolean;
}

export interface RelayAttemptTelemetry {
  clientAgent?:string;
  groupId?:string;
  affinityWhy?:import('./switchboard.js').AffinityWhy;
  engine?: "porta-native" | "codex-cli";
  requestId: string;
  sessionId?: string;
  runId?: string;
  attempt: number;
  channelId: string;
  protocol: RelayProtocol | "codex-app-server";
  requestedModel: string;
  countingBasis?: string;
  upstreamModel: string;
  /** 上游实际回报的模型可缺省。 */
  reportedModel?: string;
  /** 是否进入该次 HTTP 派发窗口。 */
  dispatched?: boolean;
  outputStarted: boolean;
  status: "in_flight" | "succeeded" | "failed" | "cancelled";
  httpStatus?: number;
  errorCode?: string;
  latencyMs: number;
  ttftMs?: number;
  usage: RelayUsageMetrics;
  createdAt: string;
}

export type RelayStreamEvent =
  | { type: "channel_selected"; channelId: string; upstreamModel: string; attempt: number }
  | {
      /**
       * 适配器收到首个有效语义分片（正文、思考、或首个原始工具参数分片）时立即发出；
       * 一旦发出该事件，本次请求严禁再执行静默切站（SSE 心跳注释不触发该事件）。
       */
      type: "output_started";
      channelId: string;
      attempt: number;
      firstSignal: SemanticStartSignal;
      ttftMs: number;
    }
  | {
      type: "channel_failover";
      fromChannelId: string;
      toChannelId: string;
      reason: string;
      attempt: number;
      preOutput: true;
    }
  | {
      type: "stream_reset";
      channelId: string;
      reason: string;
      discardedPartialToolCall: boolean;
    }
  | { type: "reasoning_delta"; delta: string; providerMeta?: ProviderOpaqueMeta }
  | { type: "text_delta"; delta: string; providerMeta?: ProviderOpaqueMeta }
  | {
      type: "tool_call";
      toolCallId: string;
      toolName: string;
      argsJson: string;
      providerMeta?: ProviderOpaqueMeta;
    }
  | {
      type: "completed";
      channelId: string;
      finishReason: ModelFinishReason;
      usage: RelayUsageMetrics;
      latencyMs: number;
      ttftMs?: number;
    }
  | {
      type: "error";
      channelId?: string;
      code: string;
      message: string;
      retryable: boolean;
      afterOutputStarted: boolean;
    };
