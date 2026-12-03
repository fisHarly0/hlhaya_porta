# 开源与自有资产复用登记表（Reuse Registry）

> 核心原则：**不要动不动造轮子**。优先复用本机已有成熟自有项目，其次直接引入许可证友好的成熟开源库（MIT / Apache-2.0 / BSD），最后在保留版权与许可证前提下局部移植高价值开源设计。

## 1. 本机自有资产（直接移植）

| 资产名称 | 本机路径 | 许可证 | 复用模块与具体去向 | 处理方式 |
| :--- | :--- | :--- | :--- | :--- |
| **gitviz** | `F:\gitviz`（主仓 `D:\AAA PROJECT\gitviz`） | MIT（本人） | `src/version-tree/`（`VersionTree.jsx`、`TreeMap.jsx`、`layout.js`、`projection.js`、`viewport.js`、`HistoryControls.jsx`、`OperationHistory.jsx`、`useHistoryPaging.js`）+ `RepoAdapter` 模型 → 移植到 `apps/web/src/zones/git-vault/` | **直接移植可视化内核**；后端由 `packages/capability-bus` 封装本地 `git` CLI 提供 HTTP `RepoAdapter`，保留“预览/恢复分离、未提交保护、worktree 试验线”铁律 |
| **local-agent-workbench** | `D:\AAA PROJECT\local-agent-workbench` | MIT（本人） | Windows DPAPI 凭据库（`vault.mjs`）、工作区路径越界校验与哈希防冲突 Diff 提案（`workspace/files.mjs`、`diff.mjs`）、用户确认执行检查命令（`checks.mjs`）、Electron Windows 便携打包脚本（`scripts/windows.ps1`） | **直接移植**到 `apps/desktop/` 与 `packages/capability-bus/` |

## 2. 本机开源参考仓（借鉴与局部移植）

| 项目名称 | 本机快照路径 | 许可证 | 借鉴 / 移植内容 | 注意事项 |
| :--- | :--- | :--- | :--- | :--- |
| **cccodroid** | `D:\AAA PROJECT\别人的项目\cccodroid` | Apache-2.0 | 对话历史可视化与操作（`gateway/gw/sessionops.mjs`、`transcript.mjs`、`queue.mjs`、前端 `04-session-flow.js`）：Rewind 回溯、Fork 分叉树、Queued 插话队列（Send Now / Stop only stops）、折叠工具步骤、回收站 30 天与 Zip 导出；定时任务安全约束（`sched.mjs`）；用量月报（`usage.mjs`） | 保留 Apache-2.0 归属声明；只抽其数据模型与交互机制，**不照搬**它过大的单文件前端组织方式（严格按 `docs/standards.md` 拆小模块） |
| **cc-switch** | `D:\AAA PROJECT\别人的项目\cc-switch` | MIT | 1) 代理与路由层（`src-tauri/src/proxy/`）：`browser_guard.rs`（本机防跨站守卫）、`circuit_breaker.rs`（渠道熔断）、`failover_switch.rs`（主备切换）、`opaque_state_rectifier.rs`（跨协议思考签名清洗）、`inline_think.rs`（`<think>` 流式剥离）、`gemini_schema.rs`（工具 Schema 清洗）、`cache_injector.rs`（前缀缓存断点）；<br>2) 外部会话解析器（`src-tauri/src/session_manager/providers/`）：支持导入 Codex、Claude Code、Gemini CLI、OpenCode、Antigravity 等本地历史会话进入对话历史可视化区 | 保留 MIT 归属声明；按职责模块化移植为 TypeScript，单文件严守 ≤ 500 行 |
| **hermes-agent** | `D:\AAA PROJECT\别人的项目\hermes-agent` | MIT | 显式记忆分层（`USER.md` 用户偏好 + `MEMORY.md` 项目/环境工作笔记）与可纠错记忆工具（`tools/memory_tool.py`） | 保留 MIT 归属声明；仅借鉴数据组织与更正语义，不引入 Python 网关运行时 |

## 3. 成熟开源依赖选型（直接 npm 安装，不自研底层）

> 下列依赖在各自 Phase 首次安装前，仍须按 `临时开工安全检查-20261022.md` 核对具体版本与官方安全公告。

| 能力领域 | 推荐开源包 | 许可证 | 为什么不自己写 | 接入阶段 |
| :--- | :--- | :--- | :--- | :--- |
| **LLM 流式与多协议基础** | `ai`（Vercel AI SDK）+ `@ai-sdk/openai` / `@ai-sdk/anthropic` / `@ai-sdk/google` | Apache-2.0 | 成熟处理 SSE 解析、tool calling、流式取消；我们在外层只写中转站特有逻辑（Failover、聚合路由、非标 `reasoning_content` 兼容） | Phase 1 |
| **Schema 校验** | `zod` | MIT | 契约边界、外部中转站/ComfyUI 响应校验与配置解析 | Phase 1 |
| **MCP 协议客户端** | `@modelcontextprotocol/sdk` | MIT | 官方协议实现，避免手写 JSON-RPC / stdio / Streamable HTTP 细节 | Phase 2 |
| **Git 读/写底座** | 系统 `git` CLI（通过受控子进程封装）或 `simple-git` | MIT | 比纯 JS 实现更快更稳、完整兼容 worktree 与本机凭证，直接喂给 `gitviz` 前端 | Phase 1/2 |
| **Markdown / 代码高亮 / Diff** | `react-markdown` + `shiki` + `diff` | MIT / BSD | 现成高质量语法高亮与行级 Diff 计算 | Phase 1 |
| **前端状态与图标** | `react` + `tailwindcss` + `lucide-react` + `zustand` | MIT / ISC | 轻量、无重型框架包袱，适合多分区工作台 | Phase 1 |
| **内置终端（可选面板）** | `@xterm/xterm` + `node-pty` | MIT | 业界标准终端模拟，不自己画终端渲染器 | Phase 2 |
| **浏览器自动化** | `playwright-core`（配合本机 Edge / Chrome CDP） | Apache-2.0 | 复用现成浏览器驱动，无需重复造 CDP 封装 | Phase 3 |

## 4. 新增复用登记流程

每当新增一个移植源码模块或引入新的核心第三方库：
1. 在本表追加一行（来源、许可证、用途、版本）；
2. 如为直接移植外部源码，在仓库根目录 `THIRD_PARTY_NOTICES.md`（首次发生移植时创建）保留上游版权与许可证全文链接；
3. 严禁引入 GPL/AGPL 等强传染许可证代码进 MIT 核心包，除非经用户明确批准并做进程级隔离。
