# 持续迭代接续文档（Handoff）

每次新会话或阶段切换从这里进入，配合 `preflight.ps1` 与 AOCI 快速恢复上下文。

## 当前版本与状态

- **当前版本**：`0.1.0`（与 `VERSION`、`package.json` 保持单一版本源一致）
- **当前阶段**：Phase 0（立项、契约定稿与接单标准化建制）已完成 → 进入 **Phase 1 开发**
- **主线路径**：`D:\AAA PROJECT\hlhaya_porta`
- **产物与分支路径**：
  - 构建输出：`F:\dev\build\hlhaya_porta`
  - 可复用缓存：`F:\dev\cache\hlhaya_porta`
  - 并行/实验分支 worktree：`F:\hlhaya_porta-worktrees\<分支名>`

## 下一步动作（双角色并行）

1. **工程负责人（Astra / Codex）**：认领 [docs/specs/001-phase1-relay-and-core-daemon.md](specs/001-phase1-relay-and-core-daemon.md)，在 `F:\hlhaya_porta-worktrees\feat-phase1-relay-core` 分支实现 `packages/relay-gateway` 与 `packages/core`，并通过本地 Mock HTTP 验收测试。
2. **设计负责人**：设计并编写 `apps/web` 桌面工作站主界面原型与假数据预览层，与用户确认视觉与交互手感。

## 版本迭代节奏约定

- `0.1.x`：Phase 1 底座（中转网关 + Core Daemon + 桌面端初版 + 基础文件/命令审批）
- `0.2.x`：Phase 2 多模态与扩展（生图/做视频异步渠道 + ComfyUI + 媒体画廊 + MCP Client + 记忆分层）
- `0.3.x`：Phase 3 自动化与多端（定时任务 + 多 Agent 编排 + 浏览器自动化 + CLI + IM 网关）
- `1.0.0`：全链路真机稳定验收后正式发布
