# Changelog

本项目采用 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 规范与语义化版本（SemVer）：
- 正式上线前使用 `0.x.y`（新增兼容功能递增次版本，兼容修复递增修订号）；
- 首次正式上线使用 `1.0.0`；
- 注释润色、内部仓库整理等零碎维护不单独刷版本号。

## [Unreleased]

### Added

- 008 接通扩展与记忆、中转遥测和交付卡索引巡检。MCP 工具按需展开并经审批，客户工作区隔离个人与跨仓记忆，未知用量单列。
- 007 接通三类媒体协议、图像和视频工作台、内容寻址资产、文稿与配方血缘。已受理异步作业跨重启续查，重生成可确认原文和参数差异。
- 006 新增双工作树协作、唯一写负责人、接线请求、改版暂停、契约与交付验收锁和跨会话托管检索。
- 合流终端夜间色与 Ctrl+K 命令面板，正式窗口覆盖日夜切换、跨区跳转和协作草稿保留。

- 001 提供四协议中转、故障切换与逐尝试用量记录，以及支持会话、Fork、SSE 和异常恢复的 SQLite Core Daemon。
- 002 提供可挂起的插话队列、多步工具循环、受控文件和命令审批、Git 历史读接口、技能与工具延迟加载，以及 Windows Electron 托盘宿主与 DPAPI 凭据桥。
- 003 将六分区页面挂载到 Electron，统一根锁文件与工作树隔离构建。新增原生工作区授权、受限事件订阅、Git 真实行级补丁与正式桌面端到端验收。
- 004 在聊天与 Git 存档树共用文件面板，可引用原文行、手改保存、比对审批冲突、审阅未提交差异并按前像撤回或从存档恢复单个文件。
- 005 提供单工作树协作任务卡、按步点名与素材授权、登记检查与只读复核、返工及预算核销。本机模拟图像和视频作业支持按原单查回丢失的回执。

## [0.1.0] - 2026-12-03

### Added
- 建立 `hlhaya_porta` Monorepo 仓库骨架（pnpm workspace + TypeScript 严格模式）。
- 定稿共享契约包 `@hlhaya-porta/contracts`（中转网关、异步生图/视频渠道、能力总线与审批流、会话与 SSE 事件流）。
- 落地双角色协作治理文档（`AGENTS.md`、`docs/roles/design.md`、`docs/roles/engineering.md`）与架构总设计（`docs/design.md`）。
- 对齐接单交付与上线验收标准：补齐 `VERSION`、`CHANGELOG.md`、`.env.example`、`LICENSE`、`SECURITY.md`、ADR、验收记录与接续文档。
- 发布 Phase 1 首个工程任务单 `docs/specs/001-phase1-relay-and-core-daemon.md`。
