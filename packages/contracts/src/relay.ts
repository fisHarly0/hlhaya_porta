export type RelayProtocol =
  | "openai-chat"
  | "openai-responses"
  | "anthropic-messages"
  | "gemini-native";

export type RoutingMode = "failover" | "aggregation";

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
  timeoutMs?: number;
}

export interface RelayRoutingPolicy {
  mode: RoutingMode;
  primaryChannelId?: string;
  failoverQueue: string[];
  retryOnStatusCodes: number[];
  maxAttempts: number;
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
  messages: ChatMessage[];
  tools?: ModelToolDefinition[];
  temperature?: number;
  maxTokens?: number;
  enableReasoning?: boolean;
  preferredChannelId?: string;
}

export type RelayStreamEvent =
  | { type: "channel_selected"; channelId: string; model: string; attempt: number }
  | { type: "channel_failover"; fromChannelId: string; toChannelId: string; reason: string }
  | { type: "reasoning_delta"; delta: string }
  | { type: "text_delta"; delta: string }
  | { type: "tool_call"; toolCallId: string; toolName: string; argsJson: string }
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
  | { type: "error"; code: string; message: string; retryable: boolean };
