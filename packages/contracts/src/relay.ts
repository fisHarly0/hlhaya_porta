export type RelayProtocol =
  | "openai-chat"
  | "openai-responses"
  | "anthropic-messages"
  | "gemini-native";

export type RoutingMode = "failover" | "aggregation";

export type SchemaSanitizeMode = "none" | "openai-compat" | "strict-gemini";

export interface StreamingTimeoutPolicy {
  /** 首包/首字超时（毫秒）：SSE 常先秒回 HTTP 200 再卡死，超时未见首字可无感切备用站 */
  ttftTimeoutMs: number;
  /** 流中途相邻分片最大静默间隔（毫秒）：超时视为中途断流，禁止盲目拼接残包 */
  idleChunkTimeoutMs: number;
  /** 整次请求硬超时上限（毫秒） */
  totalTimeoutMs: number;
}

export interface CircuitBreakerPolicy {
  /** 连续失败多少次后熔断该渠道 */
  failureThreshold: number;
  /** 熔断冷却时长（毫秒），冷却期内直接跳过该渠道，避免每轮白等超时 */
  cooldownMs: number;
  /** 半开探测阶段允许放行的试探请求数 */
  halfOpenMaxCalls: number;
}

export type ChannelHealthState = "healthy" | "degraded" | "open";

export interface RelayChannelConfig {
  id: string;
  name: string;
  protocol: RelayProtocol;
  baseUrl: string;
  /** 凭据保险库引用 ID，严禁在此存明文 Key */
  credentialRef: string;
  enabled: boolean;
  priority: number;
  /** 模型别名映射：logicalModel -> upstreamModel */
  modelMapping?: Record<string, string>;
  /** 聚合模式下声明该渠道支持的模型列表 */
  supportedModels?: string[];
  extraHeaders?: Record<string, string>;
  timeouts?: StreamingTimeoutPolicy;
  /** 部分国内中转站把思考混在正文 <think>...</think> 内，开启后由网关流式剥离为 reasoning_delta */
  parseInlineThinkTag?: boolean;
  /** 出口工具 JSON Schema 清洗策略（如 Gemini 原生接口拒收 $schema 等关键字） */
  sanitizeToolSchema?: SchemaSanitizeMode;
}

export interface RelayRoutingPolicy {
  mode: RoutingMode;
  primaryChannelId?: string;
  failoverQueue: string[];
  retryOnStatusCodes: number[];
  maxAttempts: number;
  circuitBreaker: CircuitBreakerPolicy;
}

/**
 * 协议私有思考签名/状态：同协议多轮回传保留，跨协议切换/Failover 时必须由网关剥离，防止上游报 400
 * 参考 cc-switch opaque_state_rectifier
 */
export interface ProviderOpaqueMeta {
  protocol: RelayProtocol;
  signature?: string;
  encryptedContent?: string;
  itemId?: string;
  raw?: Record<string, unknown>;
}

export interface ChatMessagePart {
  type: "text" | "reasoning" | "tool_call" | "tool_result" | "media_ref";
  text?: string;
  toolCallId?: string;
  toolName?: string;
  toolArgsJson?: string;
  toolResult?: unknown;
  isError?: boolean;
  mediaAssetId?: string;
  providerMeta?: ProviderOpaqueMeta;
}

export interface ChatMessage {
  id: string;
  role: "system" | "user" | "assistant" | "tool";
  parts: ChatMessagePart[];
  createdAt: string;
}

export interface ModelToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface RelayInvokeRequest {
  requestId: string;
  model: string;
  /** 字节级稳定的系统前缀（核心规则与常驻工具说明），用于最大化命中上游 Prompt Prefix Cache */
  staticSystemPrefix?: string;
  /** 易变的动态上下文（时间戳、检索片段、临时状态），固定后置，避免击穿前缀缓存 */
  dynamicContextSuffix?: string;
  messages: ChatMessage[];
  tools?: ModelToolDefinition[];
  temperature?: number;
  maxTokens?: number;
  enableReasoning?: boolean;
  enablePromptCache?: boolean;
  preferredChannelId?: string;
}

export type RelayStreamEvent =
  | { type: "channel_selected"; channelId: string; model: string; attempt: number }
  | {
      type: "channel_failover";
      fromChannelId: string;
      toChannelId: string;
      reason: string;
      /** 仅 preFirstToken=true 时允许无感切换；已吐出内容后断流不得静默续拼 */
      preFirstToken: boolean;
    }
  | {
      type: "stream_reset";
      reason: string;
      discardedPartialToolCall: boolean;
    }
  | { type: "reasoning_delta"; delta: string; providerMeta?: ProviderOpaqueMeta }
  | { type: "text_delta"; delta: string }
  | { type: "tool_call"; toolCallId: string; toolName: string; argsJson: string; providerMeta?: ProviderOpaqueMeta }
  | {
      type: "completed";
      usage?: {
        inputTokens?: number;
        outputTokens?: number;
        cachedInputTokens?: number;
      };
      latencyMs: number;
      ttftMs?: number;
    }
  | { type: "error"; code: string; message: string; retryable: boolean; midStream?: boolean };
