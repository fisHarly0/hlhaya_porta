# Changelog

本项目采用 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 规范与语义化版本（SemVer）：
- 正式上线前使用 `0.x.y`（新增兼容功能递增次版本，兼容修复递增修订号）；
- 首次正式上线使用 `1.0.0`；
- 注释润色、内部仓库整理等零碎维护不单独刷版本号。

## [Unreleased]

### Planned
- Phase 1：`packages/relay-gateway`（多协议中转网关 + Failover + 聚合路由）与 `packages/core`（Headless Daemon + SQLite + SSE）
- Phase 1：`apps/web` 桌面工作站交互界面与 `apps/desktop` Electron 宿主壳（DPAPI 凭据库）

## [0.1.0] - 2026-12-03

### Added
- 建立 `hlhaya_porta` Monorepo 仓库骨架（pnpm workspace + TypeScript 严格模式）。
- 定稿共享契约包 `@hlhaya-porta/contracts`（中转网关、异步生图/视频渠道、能力总线与审批流、会话与 SSE 事件流）。
- 落地双角色协作治理文档（`AGENTS.md`、`docs/roles/design.md`、`docs/roles/engineering.md`）与架构总设计（`docs/design.md`）。
- 对齐接单交付与上线验收标准：补齐 `VERSION`、`CHANGELOG.md`、`.env.example`、`LICENSE`、`SECURITY.md`、ADR、验收记录与接续文档。
- 发布 Phase 1 首个工程任务单 `docs/specs/001-phase1-relay-and-core-daemon.md`。
