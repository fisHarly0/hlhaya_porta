# 035 · 酒馆动态拼装、桌面端消息编辑与 Swipe、真 SSE 竞技场

- **状态**：实施完成待合入
- **所属分支**：`feat/035-tavern-assembly-and-arena-sse`

## 1. 规格范围与接口契约

### 1.1 酒馆动态拼装与真 `@Depth N` 消息插槽（`contracts` + `relay-gateway` + `core` + `web`）

1. **零信封污染落盘**：
   - [arena.ts](../../packages/contracts/src/arena.ts) 新增 `DepthInjectedMessage` 与 `TurnPromptContext`（`systemPrefix?`、`depthInjections?`、`assistantPrefill?`、`temperature?`），并由 `CreateTurnRequest` 与 `ArenaTurnRequest` 携带。
   - [tavernTypes.ts](../../apps/web/src/zones/chat/tavern/tavernTypes.ts) 新增 `buildTavernTurnContext(...)`；[ChatZone.tsx](../../apps/web/src/zones/chat/ChatZone.tsx) 在非 mock 模式下发送纯净用户输入与 `promptContext`，数据库 `messages` / `message_parts` 不再写入 `[TAVERN_MODE]` 拼接信封（保留 `composeTavernPrompt` / `stripTavernEnvelope` 兼容历史会话与本地模式）。
2. **四协议 `@Depth N` 槽位精确保留**：
   - [lorebook-engine.ts](../../packages/contracts/src/lorebook-engine.ts) 新增 `applyDepthInjections(messages, injections, assistantPrefill)`，不修改原数组，按 `slot = baseLen - clamp(depth, 0, baseLen)` 交错插入 `depth-inj-*` 消息，并在末尾附加通用 `depth-inj-prefill` 引导消息。
   - [request.ts](../../packages/relay-gateway/src/request.ts) 的 `makeRequest` 仅将非 `depth-inj-` 前缀的 `system` 消息提升到顶层系统提示词；`depth-inj-` 在 `openai-chat` 与 `openai-responses` 保留原始 `role` 与槽位，在 `anthropic-messages` 与 `gemini-native` 自动映射为合法 `user` 角色，避免 400 协议冲突。
   - `codex-app-server` 引擎拒绝携带 `promptContext`（返回 `400 ENGINE_OPTION_CONFLICT`）。

### 1.2 桌面端消息编辑与多版本 Swipe（`core` + `desktop` + `web`）

1. **持久化与 FTS5 同步（[message-swipes.ts](../../packages/core/src/message-swipes.ts)）**：
   - `SessionWorkbench.migrate()` 新增 `message_swipes(id, session_id, message_id, swipe_index, text, model, is_active, created_at)` 表（不改动 `messages` 6 列物理结构以兼容全仓既有写入），并在 `purge` 时级联删除 `message_swipes`。
   - `POST /api/sessions/:sid/messages/:msgId/edit`：校验会话未删除、不处于忙态（`409 SESSION_BUSY`）且消息为 `committed`，原地更新文本 part（保留非文本 parts）、更新当前激活 swipe 文本与 `arena_candidates.text`，重建 FTS5 索引。
   - `POST /api/sessions/:sid/messages/:msgId/swipe`：支持 `prev | next | select | regenerate`；`regenerate` 仅允许 `committed` 助手消息且单消息上限 `20` 个版本，截取目标序号之前历史经 `applyDepthInjections` 与 `systemPrefix` 重跑网关并将旧文本存为 `swipe_index = 0` 保留切换。
2. **桌面窄桥与 UI（[session-bridge.ts](../../apps/desktop/src/session-bridge.ts) + [MessageStream.tsx](../../apps/web/src/zones/chat/components/MessageStream.tsx)）**：
   - 新增 `editSessionMessage` 与 `swipeSessionMessage` IPC 通道与预加载暴露；聊天气泡操作区提供内联编辑、`重写`（`data-swipe-regen`）及多版本翻页 `‹ k/N ›`（`data-swipe-prev` / `data-swipe-next`）。

### 1.3 竞技场真 SSE 流与只读工具协同（`core` + `desktop` + `web`）

1. **真 SSE 推送与停机回收（[arena-service.ts](../../packages/core/src/arena-service.ts)）**：
   - 新增 `GET /api/sessions/:sid/arena/:groupId/events`（绕过 `activeFileRequests`，单组上限 `8` 路、`256 KiB` 写水位断流保护、`15s` `: keepalive\n\n`，`close()` 全量关闭流）与 `POST /api/sessions/:sid/arena/:groupId/cancel`。
   - 新增事件流 `snapshot | candidate_delta | candidate_reset | candidate_tool | candidate_done | group_done`。
2. **只读工具协同与安全护栏**：
   - `ArenaService` 在 `enableTools !== false` 时向每路候选注入非 `mcp_` 只读工具子集，支持最多 `6` 步候选私有上下文迭代并在 SQLite 持久化 `tool_steps`；运行期若模型越权调用非只读或带审批提案工具，立即返回 `isError: true`（`ARENA_READ_ONLY_TOOLS`）且不落盘任何修改。
   - 桌面端通过 `studio-bridge.ts` `ArenaStreamSubscriptions`（`porta:arena-stream`，上限 `16` 路，导航/崩溃/关闭全量回收）与 `preload.cjs` `subscribeArenaEvents` 订阅；前端 [useArenaSession.ts](../../apps/web/src/zones/chat/hooks/useArenaSession.ts) 淘汰 180ms 轮询并固定 `refreshSessionRef` 防重渲染断流。

## 2. 安全边界与失败路径核验矩阵

- **引擎冲突与越权拦截**：`codex-app-server` 拒绝 `promptContext`；竞技场仅放行非 `mcp_` 只读工具；编辑与 Swipe 严格校验会话未删除、`SESSION_BUSY` 与 `committed` 终态。
- **SSE 不阻塞停机与零孤儿订阅**：`/arena/:groupId/events` 不纳入 `activeFileRequests`，`daemon.close()`、`did-start-navigation`、`render-process-gone` 与 React `AbortController` 均有确定性清理路径。
