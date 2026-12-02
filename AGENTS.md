# AGENTS.md — hlhaya_porta 共同规则

## 项目简介

`hlhaya_porta` 是一款直连个人中转站、一体化但高度模块化的个人全能桌面 Agent。

- **技术栈**：TypeScript Monorepo（pnpm workspace）、Node.js 24+ Headless Core Daemon、SQLite、Electron 桌面壳（预留 Tauri 替换边界）、React 前端界面（`apps/web`）、MCP SDK。
- **运行平台与路径**：Windows 优先（PowerShell 环境），兼顾跨平台路径处理；主线仓固定在 `D:\AAA PROJECT\hlhaya_porta`，构建产物放 `F:\dev\build\hlhaya_porta`，缓存放 `F:\dev\cache\hlhaya_porta`，并行开发/实验分支（git worktree）统一放 `F:\hlhaya_porta-worktrees\<分支名>`，不污染 C 盘。

## 角色分工

开工前你会被告知自己的角色，然后读对应的角色文档；**不要因为自己是哪个模型就推断角色；没被告知时先问用户。**

| 角色 | 负责范围 | 角色文档 |
| :--- | :--- | :--- |
| **设计负责人** | 方向与重大决策、架构与共享契约、视觉审美与前端交互层、任务单编写、验收与把关 | [docs/roles/design.md](docs/roles/design.md) |
| **工程负责人**（Astra / Codex） | 后端引擎、中转网关、异步媒体渠道、能力总线、桌面宿主壳、数据层接线、测试与构建脚本 | [docs/roles/engineering.md](docs/roles/engineering.md) |

## 文件归属表

| 目录 / 文件 | 归属角色 | 说明 |
| :--- | :--- | :--- |
| `AGENTS.md`、`docs/roles/`、`docs/design.md`、`docs/specs/` | 设计负责人 | 规范、架构设计与任务单 |
| `packages/contracts/` | 设计负责人 | 共享类型、事件与接口契约；工程侧需调整时在汇报中提出 |
| `apps/web/` | 设计负责人 | 交互界面、视觉样式、组件与假数据预览层（工程侧按任务单接真实数据） |
| `packages/relay-gateway/`、`packages/media-channels/`、`packages/capability-bus/`、`packages/core/` | 工程负责人 | 核心服务端包、适配器与测试 |
| `apps/desktop/`、`scripts/`、根构建配置 | 工程负责人 | Electron 宿主、Windows DPAPI 凭据库、托盘与打包脚本 |

## 共同规则

1. **只 `git add` 具体文件**：严禁 `git add .` 或 `git add -A`，严禁 `reset`、`stash` 或清空文件覆盖他人改动；不擅自 `push`。
2. **提交信息格式**：
   - 工程负责人提交统一加 `[工程]` 前缀，例如：`[工程] feat(relay-gateway): 实现多协议适配与故障转移`
   - 设计负责人提交使用常规前缀，例如：`docs(spec): 新增 Phase 1 核心任务单`
3. **验证命令**：
   - 类型检查：`pnpm typecheck`
   - 单元测试：`pnpm test`
   - 构建：`pnpm build`
4. **安全红线**：
   - API Key 等敏感凭据绝不落明文到仓库、日志或普通 JSON；Windows 下走 DPAPI 加密。
   - 写本地文件与执行高危命令必须经过工作区边界校验与审批状态机。
   - 异步生图/视频提交必须支持幂等键（`idempotencyKey`），防止重试导致重复扣费。
5. **不做无关改动**：严格按当前任务范围修改，不顺手重构范围外代码。
6. **交流语言**：与用户及仓库文档一律使用简体中文。

## 文档地图

- 产品与架构总设计：[docs/design.md](docs/design.md)
- 设计负责人规范：[docs/roles/design.md](docs/roles/design.md)
- 工程负责人规范：[docs/roles/engineering.md](docs/roles/engineering.md)
- 工程任务说明目录：[docs/specs/](docs/specs/)
