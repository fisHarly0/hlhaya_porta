# ADR-0002：采用“功能分区（Zones）+ 自有/开源资产优先复用”架构

- **日期**：2026-12-03
- **状态**：已采纳（v0.1.0）

## 背景

`hlhaya_porta` 覆盖的功能跨度大（对话与历史可视化、Git 存档可视化、专门图像创作、专门视频创作、中转站路由、MCP/Skills/记忆扩展）。如果把所有界面和状态塞进单一巨型聊天壳，很快会出现几千行上帝文件、彼此耦合、难以维护的问题；如果每个基础能力都从零手写，又会严重拖慢进度并踩完别人已经踩过的坑。

## 决定

1. **前端按 6 大功能分区（Zones）物理隔离**：`chat`（含对话历史可视化）、`git-vault`（Git 存档可视化）、`image-studio`（专门图像区）、`video-studio`（专门视频区）、`relay-hub`（中转站与路由中心）、`extensions`（MCP / Skills / 定时 / 记忆）。分区之间禁止互相 import 内部文件，只通过类型化 `CrossZoneAction` 联动。
2. **明确强制工程标准**：落地 [docs/standards.md](../standards.md)，强制单向依赖、显式入口、单文件 ≤ 500 行硬警戒（推荐 ≤ 350 行）与 `zod` 边界校验。
3. **坚持反造轮子与合规复用**：落地 [docs/reuse-registry.md](../reuse-registry.md)，直接移植自有项目 `gitviz`（`version-tree/`）与 `local-agent-workbench`（DPAPI / 审批 / 打包），借鉴/移植 `cccodroid`（对话历史可视化 / Rewind / Fork / 插话队列）、`cc-switch`（中转路由与故障转移）和 `hermes-agent`（显式记忆），基础设施优先采用成熟 npm 开源包。

## 代价与约束

- 分区隔离和契约先行在前期会多写少量注册与事件总线胶水代码；换取的是每个区域可以独立开发、独立验收、互不拖累，也天然适合“设计负责人 + Astra 工程负责人”按分区/按包并行推进。
- 移植 `gitviz` 与借鉴 `cccodroid` / `cc-switch` 时须严格维护版权归属与许可证合规，并在拆入本仓时遵循 500 行单文件上限，不把上游的巨型文件原样搬进来。
