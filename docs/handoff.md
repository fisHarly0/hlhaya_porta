# 持续迭代接续文档（Handoff）

## 002 B 已接线

Core 配置 `trustedRoots` 和 `checkProfiles` 来自宿主。一个 Run 最多 8 次模型调用，每步最多 32 个工具请求；每次模型请求独立记尝试遥测。读取立即执行，写入与检查须经用户审批。未授权的会话根仍可纯聊天。

TODO(ui)：`GET/POST /api/sessions/:id/queue`，入队体为 `{clientTurnId,text,sendNow?}`，可对 `.../queue/:itemId/resume|remove|send-now` 发 POST。展示 held 与 pending，用户点击才恢复挂起项。用 `POST /api/approvals/:id/decision` 传 `{approve:boolean}`，GET 同一审批 ID 查最终状态。Git 读入口为 `GET /api/sessions/:id/git/history?limit=50&cursor=...` 和 `.../git/commits/:sha`。多步 UI 按 model_step_started 和 messageId 更新当前助手消息。停止、失败、重启后的 held 行为与用户决定一致。

## 002 进展

[002 任务单](specs/002-phase1-tools-queue-desktop.md) 已记录用户拍板的 held 行为。A 批能力总线可独立导入 `CapabilityBus.open(trustedRoot, snapshotDir, checkProfiles)`，返回工作区绑定的工具与 Git 只读适配器。普通会话字段 workspacePath 本身不授予权限。前像按内容哈希保存在 Daemon 数据目录下，由宿主路径配置控制。

## 当前工程交接 · 001 两批完成

工作分支 `feat/phase1-relay-core`。批次测试见 [验证记录](verification.md)。构建与运行参考：在此工作树用 `pnpm install --frozen-lockfile --ignore-scripts --store-dir F:\dev\cache\hlhaya_porta\store`，再运行 `pnpm build`。裸 Node 启动编译后 core/dist/cli.js；CLI 通过 `HLHAYA_PORTA_DB`、`HLHAYA_PORTA_PORT`、`HLHAYA_PORTA_HANDSHAKE`、可选 `HLHAYA_PORTA_CONFIG` 配置。配置含 channels、policy，可选 defaultModel 和 allowedOrigins；只有明确命名的 `HLHAYA_PORTA_CREDENTIAL_*` 变量可作为本地独立运行的凭据引用。

契约微调：增加 CreateSessionRequest；文本分片可携带来源绑定的私有签名；逐尝试遥测增加 in_flight，崩溃后转为失败且计费未知；工具解析事件增加 requested，UI 可与实际执行区分。TODO(ui)：SSE 带鉴权头订阅，响应头 X-Porta-Sequence 给出订阅时的序号。重连如发现快照落后，应缓冲新帧、重读会话详情并按 Run.lastEventSequence 去重。取消须显式 POST。恢复时沿用用户已拍板的四项行为，后续 002 实现队列、能力总线与桌面凭据桥。

## 001 工作分支进展

Batch A 已完成网关和编译后运行时导出测试。渠道 baseUrl 支持站点根或已含版本的 API 根。聚合时显式首选渠道优先于自动匹配；其余自动候选必须声明支持的逻辑模型。全局时间预算取首候选配置，后续尝试共用截止时间。参考验证记录中的协议与中断用例。

每次新会话或阶段切换从这里进入，配合 `preflight.ps1` 与 AOCI 快速恢复上下文。

## 当前开场任务卡（场景 A → 进入 Phase 1）

- **项目路径与分支**：`D:\AAA PROJECT\hlhaya_porta` · 分支 `main` · **开分支必须基于 `main` 最新 `HEAD`**（注意早期 `v0.1.0` 标签停在 `525381f`，不含后续契约升级；仓库版本号维持 `0.1.0` 单一版本源一致）
- **产物与分支路径**：
  - 构建输出：`F:\dev\build\hlhaya_porta`
  - 可复用缓存：`F:\dev\cache\hlhaya_porta`
  - 并行/实验分支 worktree：`F:\hlhaya_porta-worktrees\<分支名>`
- **当前阶段与目标**：Phase 0（立项、六大分区架构、反造轮子复用表、自审增强契约 [ADR-0003](adr/0003-resilience-security-and-context-engineering.md)、Astra 工程审计 P0/P1 全部合入与 `001` 修订定稿）已完成 → **正式启动 Phase 1 开发**。
- **研究资料接入**：已收录并接入 `D:\AAA PROJECT\AI 工程研究资料\2026-12-03-Agent工具懒加载与安全上下文压缩\采用记录与中文导读.md`（状态：已接入契约、效果待 Phase 1/2 实测验证）。
- **风险等级**：**中风险**（涉及本地 `127.0.0.1` HTTP/SSE 服务、SQLite 文件库并发、多协议中转转发与回环鉴权门禁）。
- **恢复与回滚路径**：工程实现均在 `F:\hlhaya_porta-worktrees\<分支名>` 独立分支分两批（Batch A 网关 / Batch B Core）提交，验收通过后再合入 `main`。
- **开工安全检查状态**：2026-12-03 已完成静态基线检查（详见 [verification.md](verification.md)）；首次 `pnpm install` 引入外部依赖前须核对依赖清单与许可证。
- **AOCI 状态**：已初始化并登记进元库 `AOCI项目接入台账.md`（当前基线为初始扫描快照，随着契约迭代存在正常的 `missing / stale / unbaselined` 增量；按台账纪律不中途 `--force` 重扫洗白，统一在 Phase 1 首批核心代码落稳后通过正式 `aoci` 流程一次对齐）。

## 下一步动作（双主责对等分工）

1. **架构与工程主负责人（Astra / Codex）**：主导仓库技术主线与共享契约，先落地 [docs/specs/001-phase1-relay-and-core-daemon.md](specs/001-phase1-relay-and-core-daemon.md)（Batch A `relay-gateway` + Batch B `core`），验收后自主拆解并继续推进后续后端批次（能力总线、插话队列、宿主凭据通道等）。
2. **产品体验与界面负责人**：聚焦 `apps/web` 六大分区桌面工作台视觉与交互层开发，并在里程碑节点执行独立浏览器/真机交叉验收。

## 版本迭代节奏约定

- `0.1.x`：Phase 1 底座（中转网关 + Core Daemon + 桌面端初版 + 基础文件/命令审批）
- `0.2.x`：Phase 2 多模态与扩展（生图/做视频异步渠道 + ComfyUI + 媒体画廊 + MCP Client + 记忆分层）
- `0.3.x`：Phase 3 自动化与多端（定时任务 + 多 Agent 编排 + 浏览器自动化 + CLI + IM 网关）
- `1.0.0`：全链路真机稳定验收后正式发布
