# hlhaya_porta 产品与架构总设计

## 1. 产品定位

`hlhaya_porta` 是一个直连个人中转站的**一体化、全模块化个人全能桌面 Agent**：
- **交互入口优先级**：桌面端（Electron，开箱即用 + 托盘常驻） → 本地 Web UI（与桌面端共用同一套前端） → CLI / TUI → IM 远程网关（飞书 / Telegram / 微信等）。
- **核心能力全覆盖**：本地代码/文件读写与 Diff 审批、受控终端、Git、联网搜索与浏览器自动化、个人知识库与文档整理、定时与长时后台任务、多 Agent 子任务编排、MCP 与 Skills 生态。
- **多模态一等公民**：原生内置**生图渠道**与**做视频渠道**（同步/异步轮询/本地 ComfyUI 工作流统一抽象），与文本/工具流平等协作。

## 2. 总体分层架构

```mermaid
flowchart TB
  subgraph Surfaces["多端表现层（无状态客户端）"]
    DESK["apps/desktop (Electron 宿主壳)"]
    WEB["apps/web (React UI，桌面与 Web 复用)"]
    CLI["CLI / TUI (Phase 3)"]
    IM["IM 网关插件 (Phase 3)"]
  end

  subgraph Core["packages/core (Headless Local Daemon)"]
    HTTP["Local HTTP + SSE/WS API (127.0.0.1)"]
    ORCH["Agent Orchestrator (Session / Run / Turn / 审批 / 定时)"]
    MEM["Memory Store (USER.md / MEMORY.md / 知识索引)"]
    SQLITE["SQLite (会话 / 事件流 / MediaJob / 用量遥测)"]
  end

  subgraph Modules["可插拔核心模块"]
    RELAY["packages/relay-gateway\n(借鉴 cc-switch：多协议 + Failover + 聚合路由)"]
    MEDIA["packages/media-channels\n(生图 & 做视频异步渠道 + ComfyUI)"]
    BUS["packages/capability-bus\n(本地工具 / Diff 提案 / MCP / Skills / 浏览器)"]
  end

  DESK --> WEB
  WEB & CLI & IM --> HTTP
  HTTP --> ORCH
  ORCH --> SQLITE
  ORCH --> MEM
  ORCH --> RELAY
  ORCH --> MEDIA
  ORCH --> BUS
```

## 3. 核心模块设计原则

### 3.1 中转网关（`packages/relay-gateway`，借鉴 `cc-switch`）
- **四协议原生支持**：`openai-chat`、`openai-responses`、`anthropic-messages`、`gemini-native`。
- **双路由模式**：
  - `failover`：主渠道遇超时 / 429 / 5xx / 额度耗尽时，按优先级队列自动无缝切往备用渠道，不中断当前推理回合。
  - `aggregation`：将多个中转站的模型聚合成统一模型目录，按所选模型自动分流到对应中转站。
- **字段兼容与遥测**：统一规范化思考过程流（`reasoning_content` / `thinking`）与工具调用事件；每次请求记录 TTFT、总延迟、Token、缓存命中与错误类型。

### 3.2 异步媒体渠道（`packages/media-channels`）
- 统一采用 **Fire-and-Poll** 幂等模型：`submit(spec, idempotencyKey)` 立即返回 `jobId`，后台 Worker 负责轮询或监听 ComfyUI WebSocket，更新 SQLite 中的 `MediaJob` 状态并推送 SSE 事件给前端。
- 内置四类可插拔 Adapter 插槽：OpenAI Images 兼容、通用异步视频/生图 REST 轮询模板、ComfyUI 本地工作流、自定义扩展插件。

### 3.3 能力总线与安全边界（`packages/capability-bus`）
- 所有工具统一声明风险等级（`read` / `write-proposal` / `exec-approval` / `network` / `media-paid`）。
- 本地文件修改默认先生成带哈希校验的 Diff 提案，用户确认后再落盘；高危终端命令需用户显式批准（可按工作区配置白名单）。
- 兼容 `.agents/skills/<name>/SKILL.md` 按需加载，并通过官方 MCP SDK 挂载外部 MCP Server。

### 3.4 桌面壳与凭据安全（`apps/desktop`）
- 优先采用 Electron 包装 `apps/web` 并托管 `packages/core` Daemon 生命周期，保持完全解耦（未来可零侵入替换 Tauri v2 壳）。
- 敏感 API Key 在 Windows 下使用 DPAPI 加密存储（参考 `local-agent-workbench` 方案），绝不写入明文配置或日志。

## 4. 分阶段路线图

- **Phase 1（可用核心底座）**：`packages/contracts` 定稿 → `relay-gateway`（多协议 + Failover + 聚合路由）→ `core` Daemon（Session/Run/Turn + SQLite + SSE）→ `capability-bus` 基础文件/命令/Skills → `apps/web` 现代桌面交互界面 + `apps/desktop` Electron 壳与 DPAPI。
- **Phase 2（多模态与生态扩展）**：`media-channels`（生图 + 异步视频 + ComfyUI + 画廊面板）+ MCP Client 管理器 + 个人记忆分层（`USER.md` / `MEMORY.md`）+ 本地知识库检索。
- **Phase 3（自动化与多端）**：定时任务与后台长运行 + 多 Agent 子任务编排 + 浏览器自动化插件 + CLI 入口 + IM 远程网关。
