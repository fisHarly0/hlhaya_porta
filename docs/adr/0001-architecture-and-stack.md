# ADR-0001：采用全栈 TypeScript + 解耦 Headless Daemon + 模块化渠道架构

- **日期**：2026-12-03
- **状态**：已采纳（v0.1.0）

## 背景

`hlhaya_porta` 需要满足四类长期诉求：
1. 桌面端优先（开箱即用、托盘常驻），同时兼容 Web UI、CLI 与后续 IM 远程网关；
2. 直连个人中转站，原生兼容 OpenAI Chat/Responses、Anthropic、Gemini 协议，并具备类似 `cc-switch` 的主备故障转移与按模型聚合路由；
3. 原生支持生图与做视频（含同步接口、异步轮询接口与本地 ComfyUI 工作流），并留出标准化扩展口；
4. 由设计负责人与 Codex 工程负责人（Astra）双角色长期迭代协作。

## 决定

1. **全新独立仓库** `D:\AAA PROJECT\hlhaya_porta`（不直接改动现有 `local-agent-workbench` 0.2.0，按需移植其已验证的 DPAPI 凭据库、工作区安全边界与打包脚本）。
2. **全栈 TypeScript Monorepo（pnpm workspace）**：前后端共享 `@hlhaya-porta/contracts`，类型即契约，降低双角色协作漂移。
3. **Headless Core Daemon（Node.js 24+ + SQLite + HTTP/SSE）**：引擎与界面彻底解耦，桌面壳（Electron，预留 Tauri v2 替换边界）、Web UI、CLI、IM 网关均作为无状态客户端接入。
4. **独立中转网关与异步媒体渠道包**：`packages/relay-gateway` 承接多协议与路由，`packages/media-channels` 用 Fire-and-Poll 幂等模型承接长时生图/视频任务。

## 代价与约束

- 相比直接二开 Cherry Studio，前期需要自己补齐 Phase 1 的核心 Daemon 与基础 UI；换取的是无上游包袱、多端一致与异步媒体一等公民支持。
- Electron 内存占用高于 Tauri，但与 Node/Playwright 生态零胶水摩擦；因核心引擎已独立为 Daemon，后续若需要可平滑替换桌面壳。
