# 001 — Phase 1：多协议中转网关与 Headless Core Daemon（修订定稿版）

> **角色指派**：工程负责人（请先阅读 [AGENTS.md](../../AGENTS.md) 与 [docs/roles/engineering.md](../roles/engineering.md)）。
> **分支基点（重要）**：必须基于 `main` 最新 `HEAD`（**不要**基于早期 `v0.1.0` 标签开分支，否则缺少后续契约提交），建议工作树：`F:\hlhaya_porta-worktrees\feat-phase1-relay-core`，构建产物与测试临时文件放 `F:\dev\build\hlhaya_porta` 与 `F:\dev\cache\hlhaya_porta`。

## 1. 目标与两批次交付划分

按可独立回滚与验收的粒度，本单分 **两个顺序提交批次** 交付：

- **Batch A（`packages/relay-gateway`）**：实现四协议适配（`openai-chat`、`openai-responses`、`anthropic-messages`、`gemini-native`）、选站路由（`failover` + `aggregation`）、熔断器（含 `half_open` 名额归还）、`output_started` 首有效语义分片边界、跨渠道私有状态隔离（`ProviderOpaqueMeta.channelId`）、`<think>` 流式拆包、工具 Schema 适配及逐尝试遥测记录，完成网关独立单测后提交第一笔 commit。
- **Batch B（`packages/core` + 构建产物裸跑验证）**：实现回环安全门禁（精确 Origin / Host / `OPTIONS` 预检 / `bootToken` 握手）、`node:sqlite` 文件库持久化（会话、分叉树、单活动 `RunRecord` 事务占位、压缩记录表、尝试级 `usage_logs`）、HTTP + Run 级 SSE 订阅与显式取消接口，完成真实本地 HTTP + 文件库集成测试及 `F:\dev\build\hlhaya_porta` 裸 Node 启动验证后提交第二笔 commit。

## 2. 已拍板的四项产品行为决定（设计负责人定稿）

1. **断开 SSE 订阅不停止生成**：客户端关闭页面或断开 `GET /api/runs/:runId/events` 仅释放该订阅监听器、心跳与积压缓冲，后台 `Run` 继续执行；只有显式调用 `POST /api/runs/:runId/cancel` 才取消上游请求。客户端重连后先调 `GET /api/runs/:runId` 与 `GET /api/sessions/:id` 读取权威快照，本单不做逐帧历史事件重放。
2. **同会话单活动 Run 与幂等占座**：`001` 首单限制同一 `sessionId` 至多一个活动 `Run`（`running` / `waiting_approval`）。相同 `(sessionId, clientTurnId)` 且请求内容摘要一致时返回原 `Run`（`200`，`deduplicated: true`）；同键异内容返回 `409 IDEMPOTENCY_CONFLICT`；会话忙时收到不同 `clientTurnId` 直接返回 `409 SESSION_BUSY`（运行中插话队列留下一单实现）。
3. **中断半截回复 UI 保留、模型上下文排除**：中途断流或显式取消时，已吐出的助手文本以 `commitState: "interrupted_partial"` 落盘（供 UI 展示并标注“已中断”），拼装后续轮次发往上游模型的上下文时**只取 `commitState === "committed"` 的消息**；未闭合的半截工具参数直接丢弃，绝不执行、不作为 `tool_call` 入库。
4. **本单历史、压缩与工具边界**：
   - 会话接口精确限定为：创建、列表、详情、会话树（`/api/sessions/tree`）与从已提交消息 Fork（`/api/sessions/:id/fork`，**包含**目标消息 `ordinal <= target.ordinal`，保留父会话不变，后续父会话新增消息不影响子会话）；软删除与回收站恢复留后续单。
   - 压缩（`compactions`）：本单建表并提供持久化读写存储层支持，不要求本单自动触发摘要压缩。
   - 工具调用：本单验收到流式分片闭合校验、并行同名工具按 `toolCallId` 精确关联及历史消息 `tool_result` 回传夹具；真实工具执行、文件 Rewind 与审批执行留 `capability-bus` 专单。

## 3. 范围与允许改动的文件

- **允许新建与修改**：
  - `packages/relay-gateway/**`
  - `packages/core/**`
  - 根 `package.json`（补充 workspace 构建/检查脚本及 `typescript`、`vitest`、`zod`、Vercel AI SDK 等依赖，汇报中列明版本与许可证；不得仅靠 `-r --if-present` 漏跑目标包）
  - `pnpm-lock.yaml`
- **禁止修改源码**：
  - `packages/contracts/src/**` 与 `packages/contracts/package.json`（允许并要求执行 `pnpm --filter @hlhaya-porta/contracts build` 编译出 gitignore 的 `dist/` 供运行时解析；若仍发现契约缺陷请在汇报提出）
  - `apps/web/**`、`docs/design.md`、`docs/standards.md`、`docs/roles/**`、`AGENTS.md`

## 4. 技术规范与精确接口契约

### 4.1 前置安全、代码体积与复用约束
- 首次执行 `pnpm install` 前按 `临时开工安全检查-20261022.md` 核对依赖版本与许可证；严禁禁用 TLS 证书校验或执行 `audit fix --force`。
- 严守 [docs/standards.md](../standards.md)：新增业务源码单文件推荐 ≤ 350 行、硬上限 **500 行**；外部输入用 `zod` 校验；禁用底层 AI SDK 默认重试（显式设 `maxRetries: 0`），由本网关独占重试与超时控制权。
- 校验 `RelayChannelConfig.extraHeaders`：命中 `FORBIDDEN_EXTRA_HEADER_NAMES`（大小写不敏感）时直接拒绝该配置，防止明文凭据绕过 `CredentialResolver`。

### 4.2 路由、流式边界、私有状态与遥测规则（`packages/relay-gateway`）
1. **候选渠道顺序**：
   - 若指定 `preferredChannelId`：该渠道启用且熔断非 `open` 时排首位；
   - `mode === "aggregation"`：筛选 `enabled === true` 且 `supportedModels` 包含 `request.model` 的渠道，按 `priority` 升序排列（`supportedModels` 缺省或为空不参与聚合匹配；无任何匹配渠道时立即返回 `NO_MATCHING_CHANNEL`，`retryable: false`）；
   - `mode === "failover"`：`primaryChannelId`（若启用）排首位，随后按 `failoverQueue` 顺序去重追加已启用渠道。
   - 总尝试次数严格受 `policy.maxAttempts` 限制，`totalTimeoutMs` 覆盖整次调用全部尝试；用户主动取消（`AbortSignal`）不计入熔断失败计数，且若占用 `half_open` 试探名额必须立即归还。
2. **首有效语义分片边界（`output_started`）**：
   - 适配器仅在收到首个有效语义负载（正文非空增量、公开思考摘要/`<think>` 内容、或首个原始工具参数分片）时立即发出 `output_started`；
   - 仅收到 `HTTP 200` 响应头或 SSE 心跳注释（`: ping` 等）**不解除** `ttftTimeoutMs`，也不算 `output_started`；流正常 EOF 但缺少各协议完成标志（如 `[DONE]`、`message_stop`、`response.completed` 或有效结束候选）视为异常早退（`PREMATURE_EOF`）。
   - `output_started` 之前遇到 `retryOnStatusCodes` 或 `ttftTimeoutMs` 超时：允许切下一候选渠道并发出 `channel_failover (preOutput: true)`；该失败尝试记一条 `RelayAttemptTelemetry`（超时或断连时 `usage.billingUncertain = true`、`usage.usageKnown = false`）。
   - `output_started` 之后遇到断流、`idleChunkTimeoutMs` 超时或早退：**严禁切站**，丢弃未闭合的半截工具调用 JSON，依次发出 `stream_reset` 与 `error (afterOutputStarted: true)`。
3. **私有状态与 Schema 适配**：
   - `ProviderOpaqueMeta` 仅当 `targetChannel.id === meta.channelId && targetChannel.protocol === meta.protocol` 时在出口克隆消息中回传，同协议换渠道或跨协议时一律剥离，且**不得原地修改**传入或已落库的历史消息对象。
   - Gemini Native 工具定义参考 `cc-switch` `gemini_schema.rs` 处理字段形态与非法关键字清洗，不简单只删 `$schema`。

### 4.3 回环门禁、SQLite 与 HTTP/SSE 协议（`packages/core`）
1. **安全门禁与握手**：
   - 仅绑定 `127.0.0.1`；支持环境变量 `HLHAYA_PORTA_BOOT_TOKEN` 注入或启动时随机生成 `bootToken`，若配置了 `runtimeHandshakeFile` 则原子写入 `DaemonRuntimeHandshake` JSON 并在正常关闭时清理。
   - `GET /health`：免鉴权，仅返回 `ApiEnvelope<HealthStatusPayload>`。
   - `OPTIONS /api/*`：当请求带 `Origin` 且经 `new URL(origin).origin` 精确命中 `allowedOrigins` 时返回 `204` 及对应 CORS 响应头（免 `bootToken`）；`Origin` 不在白名单返回 `403`。
   - 其余所有 `/api/*` 请求：`Host` 必须精确命中 `allowedHosts`；若携带 `Origin` 头则必须精确命中 `allowedOrigins`；且必须通过 `Authorization: Bearer <token>` 或 `X-Porta-Token: <token>` 通过校验（严禁从 URL Query 读取 token），违者一律返回 `403` `ApiEnvelope`。
2. **SQLite 并发与恢复约束**：
   - 采用 Node `v24.22.1` 内置 `node:sqlite`（开启 WAL、`foreign_keys = ON`、`busy_timeout`），所有写操作经过进程内串行写队列/短事务，严禁跨网络 `await` 持有事务。
   - Daemon 启动初始化时，将所有残留 `status IN ('running', 'waiting_approval')` 的 `RunRecord` 置为 `interrupted`，同步清理对应 `sessions.active_run_id`。
3. **精确 HTTP 接口表**：
   - `GET /health` → `200 ApiEnvelope<HealthStatusPayload>`
   - `POST /api/sessions` → `201 ApiEnvelope<SessionSummary>`
   - `GET /api/sessions` → `200 ApiEnvelope<SessionSummary[]>`
   - `GET /api/sessions/tree` → `200 ApiEnvelope<ConversationTreeNode[]>`
   - `GET /api/sessions/:id` → `200 ApiEnvelope<SessionDetail>`
   - `POST /api/sessions/:id/fork`（请求体 `ForkSessionRequest`）→ 校验目标消息属于该会话且 `commitState === "committed"`，复制 `ordinal <= target.ordinal` 的已提交消息生成新会话，返回 `201 ApiEnvelope<SessionDetail>`
   - `POST /api/sessions/:id/turns`（请求体 `CreateTurnRequest`）→ 单事务完成幂等核对、会话占座与 `RunRecord` 创建，立即返回 `201`（新建）或 `200`（`deduplicated: true`）`ApiEnvelope<TurnAcceptedResponse>`，后台异步驱动网关执行；绝不把 `POST` 请求本身的 `req.close` 绑到模型取消信号上
   - `GET /api/runs/:runId` → `200 ApiEnvelope<RunRecord>`
   - `GET /api/runs/:runId/events` → `text/event-stream`（需带鉴权头的 `fetch` 订阅；每帧 `data: <JSON DaemonEvent>\n\n`；`sequence` 在该 `runId` 内从 1 单调递增；慢客户端积压设上限保护；若订阅时 `Run` 已终态，发送终态 `run_finished` 后正常结束流）
   - `POST /api/runs/:runId/cancel` → 幂等取消接口；活动态时触发上游 `AbortController.abort()` 并条件更新终态为 `cancelled`，已终态时直接返回当前 `200 ApiEnvelope<RunRecord>`

## 5. 验收标准

1. **点名编译、类型与体积检查**：对 `@hlhaya-porta/contracts`、`@hlhaya-porta/relay-gateway`、`@hlhaya-porta/core` 显式执行 `typecheck`、`test`、`build` 全部退出 `0`；所有新增源码单文件 ≤ 500 行。
2. **网关真实本地 Mock HTTP 验收（Batch A）**：
   - 四种协议（Chat Completions、Responses、Anthropic Messages、Gemini Native）各自跑通真实线格式 SSE 夹具：验证公开思考摘要 / 兼容站 `reasoning_content` / `<think>` 拆包 / 无 reasoning 正常完成（OpenAI 区分不可见 `reasoning_tokens` 与可展示摘要）、并行同名工具按 `toolCallId` 独立闭合及 `finishReason`；
   - 验证同渠道第二轮保留 `ProviderOpaqueMeta`、**同协议换渠道**与跨协议自动剥离 `ProviderOpaqueMeta`，且原历史消息对象未被原地篡改；验证 Gemini 工具 Schema 转换；
   - 验证 `200 OK` 后仅发心跳注释触发 `ttftTimeoutMs` 切站、`429`/`503` 切站、连续失败进 `open` 冷却跳过、`half_open` 探测成功恢复及取消归还试探名额、聚合模式匹配与无匹配报错，并精确断言每次上游实际请求次数及 `usage_logs` 逐尝试记录（含上游未返用量时 `usageKnown: false`）；
   - 验证吐出半截工具参数或半截文本后断流：不触发切站、发出 `stream_reset` 与 `afterOutputStarted: true` 错误、残缺工具调用未入库。
3. **Core Daemon 真实本地 HTTP + F 盘文件库验收（Batch B）**：
   - 使用 `F:\dev\cache\hlhaya_porta\` 下的真实 SQLite 文件库（非纯 `:memory:`），覆盖并发连接写锁等待、关闭重开持久化、模拟崩溃遗留 `running` Run 在重启后自动转为 `interrupted`；
   - 验证合法 `Origin` 的 `OPTIONS` 预检返回 `204`，缺失/错误 `bootToken`、URL Query 传 token、非法 `Origin` 或非法 `Host` 均返回 `403`；`/health` 免鉴权可用且不含敏感信息；
   - 完整走通：创建会话 → `POST /turns` 拿 `runId` → 同 `clientTurnId` 同内容重发只产生 1 个 Run、同键异内容返 `409`、同会话并发异键返 `409` → 带头 `fetch` 订阅 `/events` → 订阅者提前断开但后台生成继续完成 → 显式 `POST /cancel` 中止进行中回合且半截回复标 `interrupted_partial`（下一轮请求上游时自动排除该半截消息） → 从已提交消息 `POST /fork` 后父子消息顺序与隔离正确。
4. **构建产物裸 Node 启动验收**：编译输出到 `F:\dev\build\hlhaya_porta`（或包构建产物目录），不依赖 `tsx`，直接用 `D:\node.js\node.exe` 启动编译后的 Core Daemon，实测 `/health` 与一次鉴权会话创建返回正常，证明 `workspace:*` 与 `@hlhaya-porta/contracts` 运行时导出完整可解析。
5. **提交纪律**：Batch A 与 Batch B 各自按接单格式（`英文类型，模块，中文拼音描述`）提交到工作分支，不加 AI/Codex 工具署名尾注，不 push。

## 6. 汇报要求

按 [docs/roles/engineering.md](../roles/engineering.md) 标准格式输出，并附：
1. 实际安装的依赖包名、精确版本与许可证清单；
2. 三个包实际跑过的测试文件数、用例数及裸 `node.exe` 启动验证输出摘要；
3. `TODO(design)` 清单、推断清单与下一单（能力总线 / 插话队列 / 桌面壳）衔接建议。
