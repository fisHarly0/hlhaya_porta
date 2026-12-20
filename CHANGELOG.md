# Changelog

本项目采用 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 规范与语义化版本（SemVer）：
- 正式上线前使用 `0.x.y`（新增兼容功能递增次版本，兼容修复递增修订号）；
- 首次正式上线使用 `1.0.0`；
- 注释润色、内部仓库整理等零碎维护不单独刷版本号。

## [Unreleased]

- （暂无）

## [3.2.0] · 2026-12-20

- **Porta Hex Hive 六角蜂巢多 Agent 协同（MIT 净室原创，047）**：在对话顶栏新增「工程 | 蜂巢协同 | 纯聊 · 故事」第三模式，内置原创 SVG 六角几何交互盘（悬停即查模型/TTFT/估算费用）与「独立思考汇总（防从众）」+「分工任务板」双视图，由 `packages/contracts/src/hive.ts`、`packages/core/src/hive-service.ts`、`apps/desktop/src/hive-bridge.ts` 经自有 SQLite 与 `RelayGateway` 驱动，零外部 AGPL 源码复制并在应用内与 `docs/ACKNOWLEDGMENTS.md` 透明致谢启发来源。
- **高审美视觉精修与按钮圆心日夜过渡（047）**：落地 DPI 免疫 `ViewTransition` 按钮圆心扩散日夜切换（`apps/web/src/theme/modeTransition.ts`）、补齐 `--term-*` 主题令牌桥接、收敛左轨导航与创作工坊三轨时间线/16:9 预监比例，并为 90 天缓存省钱热力图补齐悬停单日详情回显。
- **双源 SHA-256 桌面端内更新与官方广场流式化（047）**：新增 `apps/desktop/src/updater.ts` 与 `DesktopUpdateCard.tsx`（`api.hlhaya.cn` 主源 + `fisHarly0/hlhaya_porta` GitHub Releases 兜底、逐跳 HTTPS 重定向白名单、`*.part` 流式 SHA-256 校验失败即删）；将官方模型广场（`apps/desktop/src/plaza.ts`、`PlazaPanel.tsx`）升级为真实 SSE 增量流式输出与实时取消，并在 `Ctrl+K` 命令面板补齐直达入口。
- **四层第三方插件与扩展开发标准（047）**：新增 [docs/PLUGIN-STANDARD.md](docs/PLUGIN-STANDARD.md)，明确 Tier 1 技能包（`.agents/skills/<name>/SKILL.md`）、Tier 2 MCP 2025-06-18（stdio/http + `readOnlyTools` 审批分层）、Tier 3 角色卡/世界书/ComfyUI/Relay 内容包与 Tier 4 Zone Slice PR 规则，同步完成 `hlhaya-porta-3.2.0-setup-x64.exe` 离线安装包与 GitHub Release `v3.2.0` 发布。
- **官方广场与长对话检索合流（046）**：包含官方模型广场主窗口受限接口、站点联调适配器、连续中文词与双引号短语检索修复、记忆窗口/流式结算修复及发行前一致性检查。

## [3.2.0-rc1] · 2026-12-14

- 新增个人记录页，展示本机请求次数、官方密钥近 90 天热力图、模型用量、实际扣费和余额。
- 新增本次面板有效的官方密钥授权、模型选择与独立对话。退出会取消请求，后到的响应不能恢复旧授权。
- 本次为本地预览。没有公开发布或接入网站单点登录。

## [3.1.0] · 2026-12-10

- **模块化重构、CodeMirror 6 与受控交互终端（032–034）**：精简前端壳层与分区边界、拆分独立懒加载分区与 `CodeMirror 6` 八语言编辑块（含日/夜/跟随系统 `--cm-*` 着色），并为验证台落地零原生依赖 `RollingTextWindow`、`stdin` / `\x03` 进程树中止、`sanitizeAnsiSgrOnly` 凭据防漏与 `PATHEXT`/`COMSPEC` Windows 交互兼容。
- **酒馆动态拼装、桌面编辑/Swipe 与真 SSE 竞技场（035）**：实现 `TurnPromptContext` 与四协议 `@Depth N` 精确插入槽，消息表分离 `message_swipes` 持久化多版本编辑与 `‹ k/N ›` Swipe 翻页，并将竞技场升级为 `/events` 真 SSE 流与受 `ARENA_READ_ONLY_TOOLS` 约束的多步只读协同。
- **RAG ANN LSH 索引、代码分块与 FFmpeg 硬字幕烧录及 Studio Pro（036）**：落地 4×8-bit SimHash Multi-Probe ANN 桶表与旧库按缺失懒回填、花括号/缩进感知代码分块，内置 FFmpeg `hard_burn_in` `libass` 画面内硬字幕烧录，并升级时间线标尺交互、实时字幕预监与 Sobel 边缘护栏去白边抠图。
- **纯 Node 出站代理、上游兼容矩阵与核心崩溃自愈（037）**：零重依赖实现 HTTP `CONNECT`（含 Basic 鉴权）及 SOCKS5 RFC 1928/1929 出站隧道、`NO_PROXY` / 回环直连、伪 200 SSE 内嵌 `429/503/5xx` 自动 failover、`delta.reasoning`/`<think>`/`finish_reason` EOF 兼容，以及桌面 `2 MiB × 3` 脱敏滚动日志与 60s/3 次 `CoreRestartBudget` 自愈。
- **商业分发基础、完整支持包、三步引导与暗色主题修复（038）**：建立 30 余类错误码中文归因与双重脱敏目录（`extractPortaErrorCode`/`describePortaError`），新增 `exportSupportBundle`（`fh.stat()` 日志尾与全键脱敏包）、按需懒加载三步快速引导弹窗，并经 `data-term-scheme` 打通自定义暗色主题 `--cm-*` 高亮。
- **跨仓引用检索、Safe Mode 隔离 `tsc` 诊断、内联 AI Diff 与问题栏（039）**：新增 `find_references` 与 `workspace_diagnostics` 只读工具及 `/findReferences`/`/diagnostics` 接口（最小 env 白名单、`realpath` 仓内 containment、Safe Mode 持久化双检与 `AbortSignal` 级联中止），前端落地懒加载 `InlineDiffReviewPane` 原地审批/拒绝与 `ProblemsBar` 手动诊断跳转，全仓八包测试达 **323/323** 全绿。
- **全仓自我审计问题修复、性能优化与安全交互加固（041）**：修复 SOCKS5 IPv6 `ATYP=0x04`、HTTP `407` `PROXY_AUTH_FAILED`、`openProxiedConnection` TLS 竞态及 `embeddings`/`balance`/`connectivity` 代理与 `16 MiB` 内存上界；`UsageLedger.cacheSavings` 改为流式 `stmt.iterate()` O(1) 内存单次解析（`5200` 条 `27.02ms`）并移除未定价模型虚构费用；加固 `ArenaService` SSE 防漏与流式落库节流、桌面脱敏轮转日志与零会话支持包、前端全链路错误归因及 `CommandPalette`/`PreviewEditorPane` 交互体验，全仓八包测试达 **324/324** 全绿。
- **本地富文档解析与受控 `web_fetch` 网页提取（042）**：零新增外部运行时 npm 依赖，基于纯 TypeScript 与 Node 24 `node:zlib` 实现 DOCX/XLSX/PPTX（含 ZIP-bomb/路径穿越双检防护）、PDF 1.7（`FlateDecode` + `ToUnicode` CMap 及扫描件识别）、CSV/TSV 与线性抗 ReDoS HTML->Markdown 解析；落地受控 `fetchWebPage`（SSRF 私网/回环阻断、`<= 3` 跳防降级重定向、`gb18030` 解码与凭证脱敏）；知识库新增 DOCX/PDF 索引与 `/api/knowledge/import-url` 网页摘录入库（`sync()` 保留 `web/`），聊天附件扩展至 `8 MiB` 富文档，`CapabilityBus` 注册按需加载的 `parse_document`/`web_fetch` 并于 Safe Mode 与竞技场隔离；桌面对齐 `175` 项窄桥白名单与网页知识导入界面，全仓八包测试达 **327/327** 全绿。

## [3.0.0] · 2026-12-05

- **极简双美感界面与终端黑夜三态主题（025）**：重构无框羽量级留白视觉层次，日间「温润书页」与夜间「现代云白」默认跟随系统，「终端黑夜」仅在手动开启时激活；落地纯聊酒馆故事模式（原生兼容 Character Card V2/V3、世界书与预设链）及四端同步开源致谢名录。
- **统一生图/视频底座与 ComfyUI 公开协议引擎（026）**：收敛左轨至 5 大核心工作区并统一 `StudioZone`，内置五大视频模型家族参数合法枚举吸附、声明式点路径 JSON 生图渠道（含私网 SSRF 拦截），以及零 GPL 拷贝的 ComfyUI 工作流反解、`/object_info` 预检、`/free` 显存释放与 `<= 4fps` 内存潜空间预览。
- **全局跨区拖放总线与快创画廊像素工具箱（027）**：支持跨区 380ms 弹簧拖放与 Electron 原生 `startDrag` 文件拖出（`lstat + realpath` 核验）、`@图N` 内联提及与涂鸦批注合成，以及纯前端四角 BFS 连通域抠图与宫格切图血缘入库。
- **原生无限画布与 MCP 共享 13 类语义操作（028）**：基于单真源 `CanvasStore`（SQLite 乐观锁修订版本）提供缩放平移、视口裁剪、拉线松手径向派生节点、编组对齐与 100 步撤销重做，并向外部 Agent 暴露 `porta_canvas_read / apply` 实时协同。
- **跨区统一角色场景库、三轨漫剧时间线与内置 LGPL FFmpeg（029）**：随包内置 SHA-256 锁定 LGPL-2.1+ `ffmpeg.exe` 与 `ffprobe.exe`（零 GPL/nonfree 编译项并附源码包），打通酒馆与创作工坊共享 `PersonaStore`、`@角色/@场景` 全能多图编译、视频尾帧 `-sseof` 续接下一镜及视频/配音/软字幕三轨离线合片。
- **工作区 `DESIGN.md` 品牌契约、`Tweaks` 免重跑微调与 `HyperFrames` 动效芯片（030）**：自动感知受授权工作区品牌设计契约注入系统上下文，提供零大模型 Token 消耗的沙盒实时滑杆微调与源码无损固化，并在断网隔离离屏分区逐帧捕获直通 `image2pipe` 编码为 `MP4-as-chip` 动效卡片。
- **一问多模同屏竞技场、高阶世界书、逐块 Diff 审阅与网关缓存热力看板（031）**：支持 `2–3` 路模型受 `Switchboard` 预算保护并行流式竞速与择优采纳主线回复（未采纳列折叠归档支持回看与分叉）、`maxDepth=3` 防环递归与防 ReDoS 安全正则高阶世界书、工作区文件单 Hunk 精确退回及 90 天 Prompt 缓存省钱热力看板。

## [2.0.0] · 2026-12-04

- 合流会话深水区（FTS5 全文检索、压缩检查点、分叉对比）、上下文工程与原子变更集、受控检查台、四协议多模态与零脚本沙盒产物舱、图像视频画室 2.0、本地混合知识库（RAG Vault）、五阶段受控研发流水线、托盘超壳与 DPAPI 远程审批桥，完成 `hlhaya-porta-2.0.0-setup-x64.exe` 正式封版。

## [1.0.0] · 2026-12-03

- 发布 Windows x64 独立目录和离线安装器，内置终端运行时及 MinGit，新增可从原生保存框导出的脱敏诊断包。

- 加入 `porta` 终端伴侣和可重启恢复的只读巡检，提供配置快照切换、配额查看与托盘提案提醒。

- 增加官方 stdio 可选执行引擎、按费用来源隔离的队列、逐次命令和文件审批，以及 Windows 回环协议验收。

- 加入 36 项渠道预设、3425 探测、缓存亲和路由组、独立回环推理口与四客户端配置预览、切换和恢复。

- 合入六区工作台界面打磨，更新桌面七层 ICO、工具栏默认图标及四态系统托盘，修正导出归档中嵌套鉴权头的脱敏。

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
