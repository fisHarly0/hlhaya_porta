# 开源与自有资产复用登记表（Reuse Registry）

015 的 stdio 服务和测试客户端采用官方 TypeScript SDK 1.32.0，固定 Zod 4.6.7、fast-uri 3.1.9。esbuild 0.25.0 只在构建时使用。协议 framing、握手、能力协商和工具发现交给 SDK。仅打包 stdio 入口，随包复制实际发射的八个源包许可；本地文件授权、客户记忆隔离和 CLI 配置前像仍由本仓现有实现执行。[上游 SDK](https://github.com/modelcontextprotocol/typescript-sdk)

> 核心原则：**不要动不动造轮子**。优先复用本机已有成熟自有项目，其次直接引入许可证友好的成熟开源库（MIT / Apache-2.0 / BSD），最后在保留版权与许可证前提下局部移植高价值开源设计。

007 的云端图像、异步视频和本地工作流驱动使用 Node 内置 fetch、FormData、crypto 与本仓 CAS，按公开协议独立实现。参数化工作流来自宿主配置。PNG/AVI 验收字节由本项目测试生成，未打包第三方样例模型或素材。协议来源见 [007 规格](specs/007-phase2-media-studios-and-lineage.md)。

008 复用 Node 随附的 SQLite FTS5、已有 SSE 解析依赖与工作区边界。受控 stdio / HTTP 客户端按 MCP 公开传输协议实现。AOCI 使用宿主登记的本地可执行文件读取项目状态。协议与验收边界见 [008 规格](specs/008-phase2-extensions-memory-and-telemetry.md)。

## 1. 本机自有资产（直接移植）

| 资产名称 | 本机路径 | 许可证 | 复用模块与具体去向 | 处理方式 |
| :--- | :--- | :--- | :--- | :--- |
| **gitviz** | `F:\gitviz`（主仓 `D:\AAA PROJECT\gitviz`） | MIT（本人） | 先移植 `src/version-tree/` 下的 `layout.js`、`projection.js`、`viewport.js` 布局投影核心；因原 `VersionTree` 读取 `commits[].oid` 且分页依赖 `nextCursor` + `revision`，首期在 `apps/web/src/zones/git-vault/` 写一层轻量字段适配先接单页只读图，待后端游标稳定后再开放分页与写操作 | **分层移植**，省去前端二次重写；保留未提交保护与 worktree 试验线铁律 |
| **local-agent-workbench** | `D:\AAA PROJECT\local-agent-workbench` | MIT（本人） | 复用 `workspace/files.mjs` 的 Windows 逐段 `lstat/realpath` 路径核验与写入前哈希复核、受控子进程检查思路；注意其 `vault.mjs` 强绑定 Electron `safeStorage`，独立 Node Daemon 通过 `CredentialResolver` 抽象解耦，桌面宿主单再接受限凭据通道；打包脚本按本仓多包产物重写 | **按边界复用**，不生搬单包脚本与 Electron 主进程耦合 |

## 2. 本机开源参考仓（借鉴与局部移植）

| 项目名称 | 本机快照路径 | 许可证 | 借鉴 / 移植内容 | 注意事项 |
| :--- | :--- | :--- | :--- | :--- |
| **yetone/magpie** | `D:\AAA PROJECT\别人的项目\magpie`，`f18d4e886bd4edcfe03faec1df0645274706cf2d` | MIT，© 2026 yetone | TypeScript 重写供应商预设、前缀缓存亲和、四类冷却，以及 JSON/JSONC/TOML/ENV 配置局部编辑与 stash 恢复 | 仅对接允许的官方 API 和本机公开 HTTP 网关。许可证全文见根 THIRD_PARTY_NOTICES.md。 |
| **cccodroid** | `D:\AAA PROJECT\别人的项目\cccodroid` | Apache-2.0 | 复用 `gateway/gw/queue.mjs` 的同会话串行与客户端幂等号思路（注意其 Send Now 与 `rewindFiles` 依赖 Claude CLI 进程注入，普通 HTTP 模型调用改为在下一轮模型调用边界消费插话，文件回退走本仓 `FileSnapshotRecord`）；Fork 直接按本仓消息 `ordinal` 实现，无需搬其 JSONL 修复逻辑 | 保留 Apache-2.0 归属声明；严格按 `docs/standards.md` 拆小模块 |
| **cc-switch** | `D:\AAA PROJECT\别人的项目\cc-switch` | MIT | 1) 代理与路由层（`src-tauri/src/proxy/`）：候选选站看 `provider_router.rs`（`failover_switch.rs` 主管切站后去重与通知），移植半开名额释放（`circuit_breaker.rs`）、`<think>` 拆包（`inline_think.rs`）、同协议不同来源密文隔离（`opaque_state_rectifier.rs`）与 Gemini `parameters` / `parametersJsonSchema` 适配（`gemini_schema.rs`）；注意其 `browser_guard.rs` 默认拒一切带 Origin 请求，本仓改为精确匹配 `allowedOrigins` + `OPTIONS` 预检以兼容本地 Web；<br>2) 外部会话解析器（`src-tauri/src/session_manager/providers/`） | 保留 MIT 归属声明；底层 AI SDK 显式设 `maxRetries: 0`，避免与网关 `maxAttempts` 叠加 |
| **hermes-agent** | `D:\AAA PROJECT\别人的项目\hermes-agent` | MIT | 显式记忆分层（`USER.md` 用户偏好 + `MEMORY.md` 项目/环境工作笔记）与可纠错记忆工具（`tools/memory_tool.py`） | 保留 MIT 归属声明；仅借鉴数据组织与更正语义，不引入 Python 网关运行时 |
| **Rice-dog/code-codex** | `D:\AAA PROJECT\别人的项目\code-codex`，`37dae6105b397eb789abb976f1c897a5f6bc0def` | MIT，© 2026 Code-Codex contributors | `packages/explorer-ui/src/` 的 tree-model、file-filter、preview/tab-store、draft-store、directory-jobs 和 preview-editing 规则用于 `apps/web/src/workspace-dock/` | 原创模块与移植文件详见[目录声明](../apps/web/src/workspace-dock/NOTICE-CODE-CODEX.md)及[许可证全文](../THIRD_PARTY_NOTICES.md)。 |
| **nexu-io/open-design** | `D:\AAA PROJECT\别人的项目\open-design`，`de4359c6ee6b4f36f9585b7d6c146e26ccb7f2bf` | Apache-2.0，© 2026 Open Design contributors | 移植并增强 `apps/daemon/src/media-adapters/video.ts` 的视频家族参数吸附纯函数至 `packages/media-channels/src/video-snap.ts` | 保留 Apache-2.0 许可证全文于根 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。 |
| **CookSleep/gpt_image_playground** | `D:\AAA PROJECT\别人的项目\gpt_image_playground`，`bbddad706145f05e0b84946e1474b66707959747` | MIT，© 2026 CookSleep | 借鉴 `src/types.ts` 声明式点路径映射实现 `custom-http-image.ts`，并移植适配 `promptImageMentions.ts`（`@图N` 提及）与涂鸦坐标批注画板至 `apps/web/src/zones/studio/` | 保留 MIT 许可证全文并叠加私网 SSRF 阻断与 CAS 魔数核验。 |
| **FrameRonin** | `D:\AAA PROJECT\别人的项目\FrameRonin` | 净室交互参考（零源码复制） | 参考连通域背景透明化与均匀宫格切帧交互思路，纯 TypeScript 净室独立编写 `apps/web/src/zones/studio/tools/pixelCutTools.ts` | 纯 RGBA 数组与 HTML5 Canvas 原生实现，零外部源码拷贝与零新增运行时依赖。 |
| **joaofernandes/comfystudio** | `D:\AAA PROJECT\别人的项目\comfystudio`，`e137eefc0c04f460daf5cbe2cf972a392709398d` | MIT | 参考工作流缺失自定义节点与缺失模型文件预检思路，独立编写 `packages/media-channels/src/comfy-inspector.ts` | ComfyUI 本身仅核对公开 HTTP/WS 协议线格式，零 GPL 源码复制。 |
| **basketikun/infinite-canvas** | `D:\AAA PROJECT\别人的项目\infinite-canvas`，`a848b4694c81409992bff6950a188a8c97ec6e1b` | MIT，© 2026 basketikun | 借鉴统一创作工坊三态渐进式披露、媒体资产等比缩放数学与无限画布编排设计 | 保留 MIT 许可证全文于根 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。 |
| **Canvas-Chat, FreeCanvas & InvokeAI** | 社区公开仓库设计调研 | MIT / Apache-2.0（净室交互参考） | 借鉴跨区实体拖放挂载、空间化卡片引用与端口连线松手径向派生节点思路，本仓净室独立编写 `drag-bus.ts`、`native-drag.ts` 与 `canvas/` 组件群 | 零源码复制，结合 `StudioCas` `lstat + realpath` 包含校验与 SQLite 修订锁。 |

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

014 的标准文本费率摘自 cc-switch 固定版本 03e93b711191553e39363307c1767adac64df37c 的 src-tauri/src/database/schema.rs。渠道可覆盖本地报价，历史用量沿用入账时的费率。

016–024（2.0.0 旗舰波次）全部能力——会话 FTS5 检索与压缩、多文件原子变更集与时间点回溯、受控验证台 ANSI 剥离与诊断栈解析、四协议多模态编解码与零脚本 `<iframe sandbox="">` 预览舱、Canvas 蒙版画板与分镜故事板血缘归档、本地 FTS5 BM25 + Float32 BLOB 混合检索知识库、五阶段研发流水线与回归评测沙盒、托盘速问小窗与零入站受控远程审批桥——均基于 Node.js 24 内置 `node:sqlite` / `node:crypto` / `fetch` 与既有锁定依赖本仓原创实现，**零新增外部运行时 npm 依赖**。

025 的酒馆角色卡与世界书导入导出模块（`apps/web/src/zones/chat/tavern/stAdapter.ts`）仅对接社区公开的 Character Card V1/V2/V3 JSON 与 PNG `tEXt`（`chara` / `ccv3`）开放文件格式规范，由本仓纯 TypeScript 净室独立编写，未拷贝任何上游 AGPL-3.0 源代码，且已在 [docs/ACKNOWLEDGMENTS.md](ACKNOWLEDGMENTS.md) 与应用内开源致谢面板透明登记协议与交互灵感来源。

029 在打包工具锁表引入 Windows x64 LGPL-2.1+（`LGPL-2.1-or-later`）动态链接版 `FFmpeg n9.1-7-gb19b76de55`（连同 `ffmpeg-source-b19b76de55.tar.gz` 源码包随安装器分发，严禁含 `--enable-gpl`），仅经 `execFile` 独立子进程调用；`@角色` 多参考图槽位编译与尾帧提取续接思路参考 `LocalMiniDrama`（MIT），配音与字幕合片思路参考 `Pixelle-Video`（Apache-2.0），极简三轨时间线参考 `OpenCut`（MIT）与 `comfystudio`（MIT）。

030 的工作区 `DESIGN.md` 品牌设计契约感知（`packages/core/src/design-contract.ts`）与 `Tweaks` 免重跑实时滑杆微调面板（`packages/contracts/src/tweaks-html.ts`、`apps/web/src/shared/TweaksSidePanel.tsx`）参考 `nexu-io/open-design`（Apache-2.0）；确定性 HTML 逐帧捕获直通内置 LGPL FFmpeg `image2pipe` 合成 `MP4-as-chip` 动效卡片（`packages/core/src/hyperframes-service.ts`、`apps/desktop/src/offscreen-hyperframes.ts`）参考 `heygen-com/hyperframes`（Apache-2.0），均由本仓独立编写且零新增外部运行时依赖。

031 的一问多模同屏并行流式竞速与择优采纳主线回复（`packages/core/src/arena-service.ts`、`apps/web/src/zones/chat/ArenaComparisonRow.tsx`）交互思路参考 `CherryHQ/cherry-studio`（Apache-2.0）；90 天 Prompt 缓存命中率与省钱差额热力日历（`packages/core/src/usage-ledger.ts`、`apps/web/src/zones/relay-hub/CacheSavingsHeatmap.tsx`）统计口径参考 `sub2api-cost-console`（MIT）与 `CodexBar`（MIT）；高阶防 ReDoS 递归世界书引擎（`packages/contracts/src/lorebook-engine.ts`）与逐块 Diff Hunk 还原纯函数（`packages/contracts/src/diff-hunks.ts`）均由本仓纯 TypeScript 独立净室实现。

034 在 `apps/web` 引入 MIT 协议 `CodeMirror 6`（`@codemirror/state`、`@codemirror/view`、`@codemirror/commands`、`@codemirror/language`、`@codemirror/search`、`@lezer/highlight` 及 8 个 `@codemirror/lang-*` 懒加载语法包，替换 `WorkspaceDock` 草稿 `<textarea>`，[codemirror/dev](https://codemirror.net)）；验证台交互式流式终端采用零原生编译风险的受控子进程双路 SGR ANSI 清洗 + Core SSE + `stdin` 方案，未引入需 `node-gyp` 重编的 `node-pty` 原生插件。

042 的本地富文档解析器（`packages/capability-bus/src/document-parser.ts`：DOCX/XLSX/PPTX ZIP 解压与防 ZIP 炸弹校验、PDF 1.7 `FlateDecode` + `ToUnicode` CMap、CSV/TSV）、线性无回溯 HTML->Markdown 提取器（`packages/contracts/src/html-markdown.ts`）与受控 SSRF 防护 `web_fetch` 传输层（`packages/relay-gateway/src/web-fetch.ts`）均基于 Node 24 内置 `node:zlib` 与既有锁定依赖净室独立编写，**零新增外部运行时 npm 依赖**。

047 的 `Porta Hex Hive` 六角蜂巢多 Agent 协同（`packages/contracts/src/hive.ts`、`packages/core/src/hive-service.ts`、`apps/desktop/src/hive-bridge.ts`、`apps/web/src/zones/chat/hive/*`）、双源 SHA-256 桌面更新器（`apps/desktop/src/updater.ts`）与四层插件开发标准（`docs/PLUGIN-STANDARD.md`）均基于本仓自有 SQLite、`RelayGateway`、Node 内置 `crypto`/`fetch` 与原创 SVG 几何净室实现，**零新增外部运行时依赖、零拷贝外部 AGPL-3.0 源码**；仅在 [docs/ACKNOWLEDGMENTS.md](ACKNOWLEDGMENTS.md) 与 `AcknowledgmentsModal.tsx` 透明记录 `ccch1mneyyy/dsh-Go` 的多视角防从众圆桌交互灵感来源。
