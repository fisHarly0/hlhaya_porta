# 001 — Phase 1：多协议中转网关与 Headless Core Daemon 骨架

> **角色指派**：工程负责人（请先阅读 [AGENTS.md](../../AGENTS.md) 与 [docs/roles/engineering.md](../roles/engineering.md)）。
> **工作分支建议**：在 `F:\hlhaya_porta-worktrees\feat-phase1-relay-core` 上基于 `main` 开分支开发，产物与缓存放 `F:\dev\build\hlhaya_porta` / `F:\dev\cache\hlhaya_porta`。

## 1. 目标

实现 `hlhaya_porta` 的两大底层核心包并通过本地自动化测试：
1. **`packages/relay-gateway`**：借鉴 `cc-switch` 的多协议中转网关，支持四套协议（`openai-chat`、`openai-responses`、`anthropic-messages`、`gemini-native`）、主备故障转移（`failover`）、渠道熔断器（`CircuitBreakerPolicy`）、按模型聚合路由（`aggregation`）、流式首字前/中途断流边界保护、跨协议私有状态清洗（`ProviderOpaqueMeta`）、`<think>` 内联标签解析、工具 Schema 清洗与请求遥测。
2. **`packages/core`**：带本机回环安全守卫（`DaemonSecurityConfig`）的 Headless Local Daemon（仅监听 `127.0.0.1`），提供会话与会话分叉树 CRUD、运行状态与压缩记录持久化（SQLite）以及 SSE 流式事件输出（对齐 `@hlhaya-porta/contracts` 中的 `DaemonEvent` 与 `ApiEnvelope<T>`）。

## 2. 范围与允许改动的文件

- **允许新建与修改**：
  - `packages/relay-gateway/**`
  - `packages/core/**`
  - 根 `package.json`（仅限补充 workspace 公共 devDependencies，如 `typescript`、`tsx`、`vitest` 等，汇报中注明版本与许可证）
  - `pnpm-lock.yaml`
- **禁止修改**：
  - `packages/contracts/**`（如发现契约缺字段或冲突，记录到汇报的“契约调整建议”，不要私自改坏）
  - `apps/web/**`、`docs/design.md`、`docs/standards.md`、`docs/roles/**`、`AGENTS.md`

## 3. 不做什么（严控范围）

- 本单**不做** Electron 桌面壳、不做前端 UI、不做生图/视频渠道实现（Phase 2）、不做 MCP/浏览器自动化。
- 本单**不连接**真实收费公网 API 跑测试，所有协议适配、流式超时、熔断与安全拦截必须使用本地 Mock HTTP Server 实测验证。

## 4. 技术要求与契约对照

0. **开工安全、规范与复用前置约束**：
   - 首次执行 `pnpm install` 引入外部依赖前，遵循 `临时开工安全检查-20261022.md` 核对新增依赖版本、来源与许可证并记入汇报；严禁禁用 TLS 证书校验或盲目 `audit fix --force`。
   - 严格遵守 [docs/standards.md](../standards.md)（单向依赖、单文件推荐 ≤ 350 行 / 硬上限 500 行、边界输入用 `zod` 校验、统一使用 `ApiEnvelope<T>` 结构化信封）。
   - 严格遵守 [docs/reuse-registry.md](../reuse-registry.md) 的反造轮子原则：可直接参考本机 `D:\AAA PROJECT\别人的项目\cc-switch\src-tauri\src\proxy\` 下的路由、熔断、Schema 清洗与本机守卫逻辑，优先复用成熟开源包（如 `zod`、`ai` / 官方 SDK）。
1. **严格复用 `@hlhaya-porta/contracts`**：涵盖 `DaemonSecurityConfig`、`ApiEnvelope`、`RelayChannelConfig`、`RelayRoutingPolicy`、`CircuitBreakerPolicy`、`ProviderOpaqueMeta`、`RelayInvokeRequest`、`RelayStreamEvent`、`SessionSummary`、`SessionDetail`、`ConversationTreeNode`、`CompactionRecord`、`QueuedInputItem`、`DaemonEvent`。
2. **`packages/relay-gateway` 关键不变量**：
   - 凭据注入通过抽象 `CredentialResolver` 接口（`(credentialRef: string) => Promise<string | null>`），禁止在网关里硬编码或日志打印明文 Key。
   - **首字前 vs 流中途断流边界**：
     - 首字到达前遇到 `retryOnStatusCodes`（429 / 5xx）或超过 `ttftTimeoutMs`，按 `failoverQueue` 自动切换下一健康渠道，发出 `channel_failover`（`preFirstToken: true`）；
     - 已吐出有效文本或工具分片后遇到断流或超过 `idleChunkTimeoutMs`，**严禁**静默续拼到另一渠道，必须丢弃未闭合的半截 `tool_call` JSON，并发出 `stream_reset` + `error (midStream: true)`。
   - **熔断器**：连续失败达到 `circuitBreaker.failureThreshold` 时将该渠道置为 `open`，在 `cooldownMs` 内直接跳过，冷却到期后按 `halfOpenMaxCalls` 试探恢复。
   - **跨协议兼容**：同协议多轮请求保留 `ChatMessagePart.providerMeta`，跨协议发送/切换时自动剥离非目标协议的 `providerMeta`；支持 `parseInlineThinkTag`（`<think>...</think>` 实时拆为 `reasoning_delta`）与 `sanitizeToolSchema: "strict-gemini"`（剥离 `$schema` 等不兼容字段）；拼装上游提示词时保持 `staticSystemPrefix` 在前、`dynamicContextSuffix` 在后。
3. **`packages/core` 关键不变量**：
   - **回环安全门禁**：启动时支持传入或随机生成 `bootToken`，校验 `Authorization: Bearer <token>` 或 `X-Porta-Token`；校验请求 `Host` 与（存在时的）`Origin` 必须在 `DaemonSecurityConfig` 白名单内，否则直接返回 `403`（`ApiEnvelope` 错误格式）。
   - 使用 Node 24 内置 `node:sqlite`（若实测有稳定性限制再换轻量绑定并在汇报说明）持久化 `sessions`（含 `origin`、`parent_session_id`、`forked_from_message_id`、`deleted_at`）、`messages`、`compactions`、`usage_logs`。
   - 提供最小 HTTP API：
     - `GET /health`
     - `GET /api/sessions` / `POST /api/sessions` / `GET /api/sessions/tree` / `GET /api/sessions/:id` / `POST /api/sessions/:id/fork`
     - `POST /api/sessions/:id/turns`（触发一次模型回合，支持 `AbortSignal` 取消，并通过 SSE 推送带单调 `sequence` 的 `DaemonEvent`）

## 5. 验收标准

1. `pnpm typecheck` 全部通过，且新增源码单文件全部 ≤ 500 行。
2. `pnpm test` 全部通过，且至少覆盖以下真实本地 HTTP 测试用例：
   - 四种协议各自完成流式文本 + 思考链（含原生字段与 `<think>` 内联标签）+ 工具调用解析，以及跨协议切换时自动剥离不兼容 `providerMeta` 和 Gemini 工具 Schema 非法字段；
   - 主渠道首字超时或返回 `429` / `503` 时自动 Failover 到备用渠道，且连续失败触发熔断器在冷却期内跳过故障渠道；
   - 主渠道在吐出半截文本或半截工具 JSON 后中途断流时，准确触发 `stream_reset` 并丢弃残缺工具调用，不污染历史消息；
   - `core` Daemon 拦截缺失/错误 `bootToken` 及非法外部 `Origin` / `Host` 请求（返回 `403`）；
   - 携带合法 `bootToken` 创建会话、执行回合、Fork 子会话、查询 `/api/sessions/tree`，重启 Daemon 后持久化数据完整可读，进行中回合取消后状态落为 `cancelled`。
3. 所有代码改动按接单标准提交到工作分支（格式：`英文类型，模块，中文拼音描述`，不加 AI/Codex 工具署名尾注，不要 push）。

## 6. 汇报要回答的问题

除遵循 [docs/roles/engineering.md](../roles/engineering.md) 的标准汇报格式外，请额外回答：
1. `packages/contracts` 是否有需要补充或微调的字段？
2. `node:sqlite` 在当前 Windows Node `v24.22.1` 环境下是否稳定可用，还是引入了其他 SQLite 包？
