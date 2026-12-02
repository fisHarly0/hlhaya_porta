# hlhaya_porta 产品与架构总设计

## 1. 产品定位

`hlhaya_porta` 是一个直连个人中转站的**一体化、分区清晰、高度模块化**个人全能桌面 Agent：
- **交互入口优先级**：桌面端（Electron，开箱即用 + 托盘常驻） → 本地 Web UI（与桌面端共用同一套前端） → CLI / TUI → IM 远程网关（飞书 / Telegram / 微信等）。
- **核心设计哲学**：
  - **功能分区清晰**：按使用心智把工作台划分为 6 个独立功能区（对话与历史可视化、Git 存档可视化、专门图像区、专门视频区、中转路由中心、能力与记忆扩展），彼此解耦、按需联动。
  - **拒绝重复造轮子**：优先直接移植自有成熟资产（`gitviz`、`local-agent-workbench`）与成熟开源项目/依赖（`cccodroid`、`cc-switch`、`hermes-agent`、Vercel AI SDK、官方 MCP SDK），详见 [docs/reuse-registry.md](reuse-registry.md)。
  - **强可读与可维护**：严格执行 [docs/standards.md](standards.md) 的单向依赖、分区隔离与 500 行文件上限规范。

## 2. 六大功能分区（Zones）规划

| 分区 ID | 区域名称 | 核心职责与用户价值 | 主要复用来源 |
| :--- | :--- | :--- | :--- |
| `chat` | **对话与工作台区** | 主对话、流式思考链、折叠工具步骤、运行中插话队列（Queued / Send Now）、路径直链预览；**内置对话历史可视化**（时间线/分叉树、Rewind 回溯文件或会话、Fork 新分支会话、回收站与导出） | 借鉴 `cccodroid`（`04-session-flow`、`sessionops`、`queue`）与 `local-agent-workbench` 审批流 |
| `git-vault` | **Git 存档可视化区** | 游戏存档式 Git 版本地图（主线/试验线、节点预览与 Diff、未提交保护、独立 worktree 试验线、安全回退与操作历史） | **直接移植 `F:\gitviz\src\version-tree\`** + 本地 `git` CLI 适配 |
| `image-studio` | **图像创作区** | 专门的生图工作台：云端中转生图（OpenAI Images / Flux / Imagen）与本地 ComfyUI 工作流、参考图输入、参数预设、批次画廊、一键发送到对话或视频区首帧 | 复用 `packages/media-channels`（`image` 驱动） |
| `video-studio` | **视频创作区** | 专门的做视频工作台：文生视频 / 图生视频（接图像区首帧）、异步轮询任务队列（Veo / Sora / 可灵 / Runway / 即梦 / ComfyUI）、实时进度条与断点恢复、本地播放器与分镜资产归档 | 复用 `packages/media-channels`（`video` 异步驱动） |
| `relay-hub` | **中转站与路由区** | 多中转站接入（四协议）、主备故障转移队列（Failover）、按模型聚合路由（Aggregation）、一键连通/工具自测、延迟/Token/费用统计仪表板 | 借鉴 `cc-switch` 与 `cccodroid` 用量统计 |
| `extensions` | **能力与记忆扩展区** | MCP Server 一键挂载管理、Skills（`.agents/skills/`）管理、定时任务（带无人值守安全与费用上限）、显式记忆编辑（`USER.md` / `MEMORY.md`）、Safe Mode 故障隔离开关 | `@modelcontextprotocol/sdk`、`hermes-agent` 记忆模型、`cccodroid` 定时任务约束 |

## 3. 总体分层架构

```mermaid
flowchart TB
  subgraph Surfaces["多端表现层（无状态客户端）"]
    DESK["apps/desktop (Electron 宿主壳 + Windows DPAPI + 托盘)"]
    subgraph WEB["apps/web (React 分区工作台，桌面与 Web 复用)"]
      Z1["chat\n对话 + 历史可视化"]
      Z2["git-vault\nGit 存档可视化 (gitviz)"]
      Z3["image-studio\n专门图像区"]
      Z4["video-studio\n专门视频区"]
      Z5["relay-hub\n中转路由中心"]
      Z6["extensions\nMCP/Skills/记忆/定时"]
    end
    CLI["CLI / TUI (Phase 3)"]
    IM["IM 网关插件 (Phase 3)"]
  end

  subgraph Core["packages/core (Headless Local Daemon, 127.0.0.1 HTTP + SSE)"]
    API["统一契约 API + SSE 事件流"]
    ORCH["Agent Orchestrator (Session/Run/Turn/Queue/Rewind/Fork/审批)"]
    MEM["Memory Store (USER.md / MEMORY.md / 知识索引)"]
    SQLITE["SQLite (会话树 / 事件日志 / MediaJob / 用量遥测)"]
  end

  subgraph Modules["可插拔核心模块"]
    RELAY["packages/relay-gateway\n(借鉴 cc-switch：多协议 + Failover + 聚合路由)"]
    MEDIA["packages/media-channels\n(生图 & 做视频异步幂等渠道 + ComfyUI)"]
    BUS["packages/capability-bus\n(文件/Diff 提案 / 受控终端 / Git Adapter / MCP / Skills)"]
  end

  DESK --> WEB
  WEB & CLI & IM --> API
  API --> ORCH
  ORCH --> SQLITE
  ORCH --> MEM
  ORCH --> RELAY
  ORCH --> MEDIA
  ORCH --> BUS
```

## 4. 关键模块机制要点

1. **中转网关（`packages/relay-gateway`）**：四协议原生支持（`openai-chat`、`openai-responses`、`anthropic-messages`、`gemini-native`）；主备 `failover` 与按模型 `aggregation` 双路由；规范化 `reasoning_delta` 与工具调用；全链路 TTFT/Token 遥测。
2. **对话历史可视化（借鉴 `cccodroid`）**：会话支持 `parentSessionId` 与 `forkedFromMessageId`，可绘出会话分叉树与回合时间线；支持在任意历史消息点触发 **Rewind**（仅撤回文件改动 / 截断并分叉新会话）和 **Fork**，删除进 30 天回收站，支持 Zip 导出/导入。
3. **Git 存档可视化（移植 `gitviz`）**：直接沿用 `gitviz` 宿主无关可视化核心，坚持“节点对应真实提交、预览不改工作区、有未提交改动阻止切换恢复、试验走独立 worktree”铁律。
4. **异步媒体渠道（`packages/media-channels`）**：Fire-and-Poll 幂等模型（`idempotencyKey` 防重复扣费），后台 Worker 负责轮询或监听 ComfyUI WebSocket，产物入 SQLite 资产表，支撑 `image-studio` 与 `video-studio` 跨区联动（如图像一键送视频首帧）。
5. **安全边界**：Windows DPAPI 加密凭据、五级能力风险模型、本地文件 Diff 哈希防冲突提案、无人值守定时任务自动拒绝高危操作并限额。

## 5. 分阶段迭代路线图

- **Phase 1（`0.1.x` 核心底座 + 工作台初版）**：
  - `packages/relay-gateway` + `packages/core`（含会话分叉树与运行中插话队列数据结构）
  - `apps/web` 分区工作台壳 + `chat`（含对话历史可视化原型）+ `relay-hub` + `git-vault`（移植 `gitviz` 可视化核心）
  - `apps/desktop` Electron 壳（移植 `local-agent-workbench` 的 DPAPI 与基础工作区审批）
- **Phase 2（`0.2.x` 图像/视频专区与扩展生态）**：
  - `packages/media-channels` + `image-studio` 专区 + `video-studio` 专区（云端生图/异步视频 + ComfyUI + 跨区首帧联动）
  - `extensions` 专区（MCP Client 管理 + Skills + `USER.md`/`MEMORY.md` 显式记忆 + 本地知识检索）
- **Phase 3（`0.3.x` 自动化与多端延伸）**：
  - 定时任务与后台长运行 + 多 Agent 子任务编排 + Playwright 浏览器自动化 + CLI + IM 远程网关
- **正式版（`1.0.0`）**：全链路真机稳定验收、独立审查清零与可安装发行包发布。
