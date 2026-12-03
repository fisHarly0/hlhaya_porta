# 持续迭代接续文档（Handoff）

每次新会话或阶段切换从这里进入，配合 `preflight.ps1` 与 AOCI 快速恢复上下文。

## 当前开场任务卡（场景 A → 进入 Phase 1）

- **项目路径与分支**：`D:\AAA PROJECT\hlhaya_porta` · 分支 `main` · 基线版本 `v0.1.0`（与 `VERSION`、`package.json` 保持单一版本源一致）
- **产物与分支路径**：
  - 构建输出：`F:\dev\build\hlhaya_porta`
  - 可复用缓存：`F:\dev\cache\hlhaya_porta`
  - 并行/实验分支 worktree：`F:\hlhaya_porta-worktrees\<分支名>`
- **当前阶段与目标**：Phase 0（立项、六大分区架构、反造轮子复用表、自审增强契约 [ADR-0003](adr/0003-resilience-security-and-context-engineering.md)、接单标准化、AOCI 基线与开工安全静态检查）已完成 → 进入 **Phase 1 开发**。
- **研究资料接入**：已收录并接入 `D:\AAA PROJECT\AI 工程研究资料\2026-12-03-Agent工具懒加载与安全上下文压缩\采用记录与中文导读.md`（状态：已接入契约、效果待 Phase 1/2 实测验证）。
- **风险等级**：**中风险**（涉及本地 `127.0.0.1` HTTP/SSE 服务、SQLite 持久化、多协议中转转发与凭据接口边界）。
- **恢复与回滚路径**：开发工作在 `F:\hlhaya_porta-worktrees\<分支名>` 独立分支进行，不直接污染 `main`；通过 `v0.1.0` 基线标签可随时回退。
- **开工安全检查状态**：2026-12-03 已完成静态基线检查（详见 [verification.md](verification.md)）；首次 `pnpm install` 引入外部依赖前需复核依赖清单与官方安全公告。
- **AOCI 状态**：已初始化并登记进元库 `AOCI项目接入台账.md`（基线 29 文件，`authoring_required`，missing 26，计划在 Phase 1 核心代码落稳后完成首批语义条目对齐）。

## 下一步动作（双角色并行）

1. **工程负责人（Astra / Codex）**：认领 [docs/specs/001-phase1-relay-and-core-daemon.md](specs/001-phase1-relay-and-core-daemon.md)，在 `F:\hlhaya_porta-worktrees\feat-phase1-relay-core` 分支实现 `packages/relay-gateway` 与 `packages/core`，并通过本地 Mock HTTP 验收测试。
2. **设计负责人**：设计并编写 `apps/web` 桌面工作站主界面原型与假数据预览层，与用户确认视觉与交互手感。

## 版本迭代节奏约定

- `0.1.x`：Phase 1 底座（中转网关 + Core Daemon + 桌面端初版 + 基础文件/命令审批）
- `0.2.x`：Phase 2 多模态与扩展（生图/做视频异步渠道 + ComfyUI + 媒体画廊 + MCP Client + 记忆分层）
- `0.3.x`：Phase 3 自动化与多端（定时任务 + 多 Agent 编排 + 浏览器自动化 + CLI + IM 网关）
- `1.0.0`：全链路真机稳定验收后正式发布
