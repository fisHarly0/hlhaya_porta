# hlhaya_porta

直连个人中转站、一体化但高度模块化的个人全能桌面 Agent。

## 核心特性规划

- **解耦运行态**：本地 Headless Core Daemon（HTTP + SSE/WS + SQLite），桌面端优先（Electron），同套契约兼容 Web UI、CLI 与 IM 网关扩展。
- **多协议中转网关（借鉴 `cc-switch`）**：原生支持 OpenAI Chat/Responses、Anthropic Messages、Gemini Native，支持主备故障转移（Failover）与按模型聚合路由（Aggregation），带用量与延迟遥测。
- **异步生图与做视频渠道**：统一 `submit / poll / cancel` 幂等任务模型，覆盖 OpenAI Images、异步视频轮询接口（Veo / Sora / 可灵 / Runway / 即梦等）与 ComfyUI 本地工作流。
- **统一能力总线**：本地文件读写与 Diff 提案审批、受控终端、Git、MCP Client、Skills 加载器、浏览器自动化与个人记忆分层。

## 仓库结构

```text
hlhaya_porta/
├── AGENTS.md                   # 双角色共同规则与文件归属
├── docs/
│   ├── design.md               # 产品与架构总设计
│   ├── roles/                  # 设计负责人 / 工程负责人角色规范
│   └── specs/                  # 编号工程任务说明（派发给 Codex / Astra）
├── packages/
│   ├── contracts/              # 共享 TypeScript 契约（设计负责人定稿，前后端共用）
│   ├── relay-gateway/          # 中转站多协议适配、路由与故障转移
│   ├── media-channels/         # 生图与视频生成异步渠道
│   ├── capability-bus/         # 工具注册、文件/终端、MCP 与 Skills
│   └── core/                   # Headless Core Daemon（会话/运行/状态/记忆）
└── apps/
    ├── web/                    # 前端交互界面（桌面端与 Web UI 共享）
    └── desktop/                # Electron 桌面宿主壳（DPAPI 凭据、托盘、打包）
```

## 协作入口

- 共同规则与文件归属：[AGENTS.md](AGENTS.md)
- 架构总设计：[docs/design.md](docs/design.md)
- 任务单目录：[docs/specs/](docs/specs/)
