# 001 — Phase 1：多协议中转网关与 Headless Core Daemon 骨架

> **角色指派**：工程负责人（请先阅读 [AGENTS.md](../../AGENTS.md) 与 [docs/roles/engineering.md](../roles/engineering.md)）。
> **工作分支建议**：在 `F:\hlhaya_porta-worktrees\feat-phase1-relay-core` 上基于 `main` 开分支开发，产物与缓存放 `F:\dev\build\hlhaya_porta` / `F:\dev\cache\hlhaya_porta`。

## 1. 目标

实现 `hlhaya_porta` 的两大底层核心包并通过本地自动化测试：
1. **`packages/relay-gateway`**：借鉴 `cc-switch` 的多协议中转网关，支持四套协议（`openai-chat`、`openai-responses`、`anthropic-messages`、`gemini-native`）、主备故障转移（`failover`）、按模型聚合路由（`aggregation`）、思考流规范化（`reasoning_delta`）与请求遥测。
2. **`packages/core`**：Headless Local Daemon（监听 `127.0.0.1`），提供最小可用的会话 CRUD、运行状态持久化（SQLite）与 SSE 流式事件输出（对齐 `@hlhaya-porta/contracts` 中的 `DaemonEvent`）。

## 2. 范围与允许改动的文件

- **允许新建与修改**：
  - `packages/relay-gateway/**`
  - `packages/core/**`
  - 根 `package.json`（仅限补充 workspace 公共 devDependencies，如 `typescript`、`tsx`、`vitest` 等，汇报中注明版本与许可证）
  - `pnpm-lock.yaml`
- **禁止修改**：
  - `packages/contracts/**`（如发现契约缺字段或冲突，记录到汇报的“契约调整建议”，不要私自改坏）
  - `apps/web/**`、`docs/design.md`、`docs/roles/**`、`AGENTS.md`

## 3. 不做什么（严控范围）

- 本单**不做** Electron 桌面壳、不做前端 UI、不做生图/视频渠道实现（Phase 2）、不做 MCP/浏览器自动化。
- 本单**不连接**真实收费公网 API 跑测试，所有协议适配与故障转移必须使用本地 Mock HTTP Server 实测验证。

## 4. 技术要求与契约对照

0. **开工安全、规范与复用前置约束**：
   - 首次执行 `pnpm install` 引入外部依赖前，遵循 `临时开工安全检查-20261022.md` 核对新增依赖版本、来源与许可证并记入汇报；严禁禁用 TLS 证书校验或盲目 `audit fix --force`。
   - 严格遵守 [docs/standards.md](../standards.md)（单向依赖、单文件推荐 ≤ 350 行 / 硬上限 500 行、边界输入用 `zod` 校验、统一结构化错误信封）。
   - 严格遵守 [docs/reuse-registry.md](../reuse-registry.md) 的反造轮子原则：优先复用成熟开源包（如 `zod`、`ai` / 官方 SDK），中转站路由与故障转移可直接参考本机 `D:\AAA PROJECT\别人的项目\cc-switch` 源码，严禁凭空手写复杂 SSE/解析轮子。
1. 严格复用 `@hlhaya-porta/contracts` 中定义的 `RelayChannelConfig`、`RelayRoutingPolicy`、`RelayInvokeRequest`、`RelayStreamEvent`、`SessionSummary`、`SessionDetail`、`ConversationTreeNode`、`QueuedInputItem`、`DaemonEvent`。
   - `sessions` 表需原生包含 `parent_session_id`、`forked_from_message_id`、`deleted_at` 字段，并暴露 `GET /api/sessions/tree` 返回 `ConversationTreeNode[]`，以及 `POST /api/sessions/:id/fork` 支撑对话历史可视化。
2. `packages/relay-gateway`：
   - 凭据注入通过抽象 `CredentialResolver` 接口（`(credentialRef: string) => Promise<string | null>`），禁止在网关里硬编码或日志打印明文 Key。
   - 故障转移：当主渠道返回 `retryOnStatusCodes`（如 429 / 500 / 502 / 503 / 504）或网络超时时，按 `failoverQueue` 自动切换下一渠道，发出 `channel_failover` 事件并无缝继续流式输出。
   - 聚合路由：`mode === "aggregation"` 时根据 `request.model` 匹配 `supportedModels` 与 `modelMapping` 路由到对应渠道。
   - 思考链兼容：正确解析 OpenAI 兼容中转站的 `reasoning_content`、Anthropic 的 `thinking` delta、Gemini 的 thought part，统一输出 `reasoning_delta`。
3. `packages/core`：
   - 使用 Node 24 内置 `node:sqlite` 或轻量 SQLite 绑定持久化 `sessions`、`messages`、`usage_logs`。
   - 提供最小 HTTP API：
     - `GET /health`
     - `GET /api/sessions` / `POST /api/sessions` / `GET /api/sessions/:id`
     - `POST /api/sessions/:id/turns`（触发一次模型回合，流式写入 SSE 或通过 `GET /api/sessions/:id/events` 推送 `DaemonEvent`）
   - 支持通过 `AbortSignal` 取消进行中的回合。

## 5. 验收标准

1. `pnpm typecheck` 全部通过（含 `packages/contracts`、`packages/relay-gateway`、`packages/core`）。
2. `pnpm test` 全部通过，且至少覆盖以下真实本地 HTTP 测试用例：
   - 四种协议各自完成流式文本 + 思考链 + 工具调用解析；
   - 主渠道返回 `429` / `503` 时自动 Failover 到备用渠道并成功完成回合；
   - 聚合模式下不同模型准确路由到对应渠道并应用 `modelMapping`；
   - `core` Daemon 启动后通过真实 HTTP 请求创建会话、发一轮对话、收到完整 `DaemonEvent` 流，重启 Daemon 后仍可读回持久化会话；
   - 进行中的回合可被取消并落盘为 `cancelled`。
3. 所有代码改动按接单标准提交到工作分支（格式：`英文类型，模块，中文拼音描述`，不加 AI/Codex 工具署名尾注，不要 push）。

## 6. 汇报要回答的问题

除遵循 [docs/roles/engineering.md](../roles/engineering.md) 的标准汇报格式外，请额外回答：
1. `packages/contracts` 是否有需要补充或微调的字段？
2. `node:sqlite` 在当前 Windows Node v24.22.1 环境下是否稳定可用，还是引入了其他 SQLite 包？
