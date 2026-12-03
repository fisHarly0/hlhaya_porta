# 工程交接

## 003 集成协作

集成树基点为 `2d76672`，根依赖与构建合流见 `eab4ed8`。冻结补充见 [003](specs/003-phase1-desktop-web-integration.md)。工程主编 Core、能力总线、桌面宿主与 E2E。界面侧在已有 Web 接线基础上主编 Git 详情加载、失败与演示数据隔离。Web 实际入口统一消费以下传输类型。

- `window.porta.pickWorkspace()` 无参数，返回 `{path:string} | null`。成功后重读 `status().trustedRoots` 并选中新根。取消保留原选项。
- `GitChangedFile.patch` 含 `kind`。text 的 `hunks[]` 带 `header,oldStart,newStart,lines`，lines 保留 Git 前缀；其余为 empty、binary、too_large、restricted。remote 缺失 patch 时提示数据不可用。
- `subscribeRunEvents(runId,onEvent,{onOpen(sequence),onClose(error?)})` 返回独立退订函数。错误后客户端重建订阅并核对权威快照。

## 接续位置

Phase 1 的 001 和 002 已在本地分支 `feat/phase1-relay-core` 实现。基点为 `main@d8eb42d`，工作树为 `F:\hlhaya_porta-worktrees\feat-phase1-relay-core`。仓库版本为 `0.1.0`，本轮提交归入 Unreleased。产品体验工作树负责 `apps/web/**`。批次范围与验收证据见 [001](specs/001-phase1-relay-and-core-daemon.md)、[002](specs/002-phase1-tools-queue-desktop.md) 和 [验证记录](verification.md)。

| 批次 | 已实现的入口 |
| --- | --- |
| 001 A · `44d65f1` | 四协议 SSE 网关、聚合与故障切换、熔断、首次有效输出边界、按尝试记账 |
| 001 B · `a20ff58` | 回环 Daemon、启动令牌、SQLite 文件库、会话与 Fork、幂等占位、Run 快照与 SSE、显式停止和重启恢复 |
| 002 A · `7a2cb37` | 受控文件读取、可寻址前像与差异提案、固定命令审批、Git 历史和详情、技能及工具延迟加载 |
| 002 B · `12cb529` | 持久插话队列、挂起与恢复、多步工具循环、按工具调用 ID 回传、文件与命令审批 API |
| 002 C · desktop | Windows Electron 窗口、托盘、Core 子进程生命周期、限定引用的 DPAPI 凭据桥 |

## 启动与数据

在工程工作树安装和构建后可以分别启动独立 Core 或桌面宿主。两种入口均支持用 `HLHAYA_PORTA_CONFIG` 指定 UTF-8 JSON 配置文件。配置有 `channels`、`policy`，可选 `defaultModel`、`allowedOrigins`、`trustedRoots`、`checkProfiles`。

```powershell
pnpm install --frozen-lockfile --ignore-scripts --store-dir F:\dev\cache\hlhaya_porta\store
pnpm run build
```

- 独立 Core 使用 `D:\node.js\node.exe F:\dev\build\hlhaya_porta\feat-phase1-relay-core\packages\core\dist\cli.js`。默认监听 `127.0.0.1` 随机端口，可用 `HLHAYA_PORTA_DB`、`HLHAYA_PORTA_PORT`、`HLHAYA_PORTA_HANDSHAKE` 指定数据库、端口和握手文件。独立模式的 `credentialRef` 须引用 `HLHAYA_PORTA_CREDENTIAL_*` 环境变量。默认握手文件只授权当前 Windows SID。
- 桌面宿主使用 `pnpm --filter @hlhaya-porta/desktop start`。配置启用的渠道决定哪些凭据可录入。主进程以 Windows safeStorage 加密后写入用户目录 `%APPDATA%\hlhaya_porta\credentials.sqlite`，限定子进程通过私有 IPC 按引用解析。窗口关闭后驻留托盘，选“退出”关闭 Core。宿主页面提供状态、凭据录入、创建会话。
- 本机测试库放在 `F:\dev\cache\hlhaya_porta\tests`。交付产物在 `F:\dev\build\hlhaya_porta\feat-phase1-relay-core`，对应本分支工作树的 `dist` 联接。F 盘 pnpm store、已校验 Electron 运行时及构建产物供界面联调复用，待该分支完成联调或移除后可清理专用产物。构建、类型与测试的本轮输出记录在同一项目缓存下的 `002-typecheck.log`、`002-tests.log`。

本轮临时依赖递归清理被自动审批以 `blocked by policy` 拒绝。一次性排版工具的 62 个普通文件已移入 `F:\Codex\待清理\2026-12-03\hlhaya_porta-002\format-001`。工作树根、relay-gateway、core、capability-bus、desktop 的五处 `node_modules` 含联接，保留在 F 盘供本分支继续构建与联调。该分支联调结束后可按同批 `manifest.json` 中的实际路径清理工作树安装物，联接目标须单独处理。

## TODO(ui) 接线

- **发送与停止。** 空闲会话调用 `POST /api/sessions/:id/turns`。忙时显式排队，`POST /api/sessions/:id/queue` 接受 `{clientTurnId,text,sendNow?}`。同一发送动作重试沿用原 ID。`GET /api/sessions/:id/queue` 可重读队列。用户停止、Run 失败或进程恢复后，未消费消息全部置为 `held`。挂起项保留，用户可立即另发普通消息。对条目显式 POST `resume`、`remove` 或 `send-now`。Send Now 在下一次模型调用前消费，本 Run 没有后续模型步时转入下一轮。
- **流与审批。** 用带鉴权头的 fetch 订阅 `GET /api/runs/:id/events`。以订阅响应头 `X-Porta-Sequence` 对照 Run 快照，重读会话并按 `lastEventSequence` 去重。按 `model_step_started` 的 `messageId` 区分同一 Run 中的助手消息。关闭订阅释放连接，停止生成走 `POST /api/runs/:id/cancel`。会话详情可恢复待审批列表。展示提案后调用 `POST /api/approvals/:id/decision`，传 `{approve:boolean}`，用 `GET /api/approvals/:id` 查询最终状态。
- **Git 存档。** `GET /api/sessions/:id/git/history?limit=50&cursor=...` 支持分页，`STALE_CURSOR` 时从首页重新拉取。`GET /api/sessions/:id/git/commits/:sha` 返回指定提交详情。宿主配置授予工作区根权限，前端提交的 `workspacePath` 只负责选取。读适配器返回脏工作区状态，供界面展示。
- **桌面集成。** 当前可信壳页使用六个窄 IPC 方法。接入六分区时须由宿主为队列、审批、Git、SSE 增加对应的受限桥接及订阅清理，并联调前端。令牌与凭据解析归主进程。桌面端到端 UI 验收仍待两工作树集成。

## 维护时要保留的边界

网关独占重试，已产生有效输出的请求中断后保留半截回复供显示。模型上下文只取已提交消息。按渠道绑定私有协议元数据。未知用量保留未知，在途尝试重启后记为失败且计费未知。

一次 Run 上限 8 次模型调用，每步上限 32 个工具调用。默认只暴露基础工具目录，显式搜索后才加载 deferred Schema。文件审批执行前重新验路径和内容哈希，前像按 SHA-256 保存。固定检查命令以当前 Windows 用户执行，宿主配置是该能力的信任边界。共享契约包含队列项、审批状态、会话详情、模型步事件与只读 Git 数据。

AOCI 使用项目绑定的本地 CLI 查看状态。开工基线的语义条目仍待维护。历史研究、协议来源与版本路线分别见 [复用台账](reuse-registry.md)、[ADR](adr/) 与 [总设计](design.md)。
