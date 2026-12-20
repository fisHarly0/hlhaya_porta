# 工程交接

## 2026-12-20 · 3.2.0 正式发布（六角蜂巢协同、双源更新、官方广场流式与插件标准）

- **版本与公开仓基线**：`VERSION` 与全部 9 个 `package.json` 已由 `versions.json`（`version: 3.2.0, build: 2, task: 047`）同步至 `3.2.0`，`feat/047-v32-desktop-polish` 已快进合入 `main` 并推送至公开仓 `https://github.com/fisHarly0/hlhaya_porta` 及正式发行 `v3.2.0`。
- **四个阶段闭环**：
  1. **视觉与交互精修**：新增 `apps/web/src/theme/modeTransition.ts`（按钮圆心 ViewTransition 日夜切换）、补全 `--term-*` 令牌桥接、收敛创作工坊三轨时间线与 16:9 预监视窗、补齐 90 天缓存热力图悬停单日指标。
  2. **双源更新与官方广场流式**：新增 `apps/desktop/src/updater.ts` + `DesktopUpdateCard.tsx`（`api.hlhaya.cn` 主源 + `fisHarly0/hlhaya_porta` GitHub Releases 兜底、逐跳 HTTPS 允许名单、流式 `.part` SHA-256 校验失败即删）；`plaza.ts` / `PlazaPanel.tsx` 升级为真实 SSE 增量流与 `cancel`，复用 `porta:plaza-delta` 窗口事件不破坏 `window.porta` 键白名单。
  3. **Porta Hex Hive 六角蜂巢协同**：在对话顶栏落地「工程 | 蜂巢协同 | 纯聊 · 故事」，新增 `packages/contracts/src/hive.ts`、`packages/core/src/hive-service.ts`、`apps/desktop/src/hive-bridge.ts` 及 `apps/web/src/zones/chat/hive/*`（`HexHiveDial`、`HexHiveWorkspace`、`HiveCouncilPane`、`HiveTaskboardPane`），MIT 净室实现防从众独立思考汇总与分工任务板，零外部 AGPL 源码复制，并在 `docs/ACKNOWLEDGMENTS.md` 与 `AcknowledgmentsModal.tsx` 登记启发致谢。
  4. **第三方扩展规范与打包**：新增 [插件开发标准](PLUGIN-STANDARD.md) 定义 Tier 1–4 扩展契约与 v3.3.0 清单路线；构建 Windows x64 离线安装器 `hlhaya-porta-3.2.0-setup-x64.exe` 并发布至 GitHub Releases 与 `https://porta.hlhaya.cn/`。
- **未变更 / 待续项**：`F:\hlhaya_porta-worktrees\feat-026-comfyui-media-spine` 保持原样隔离未动；`harly-api` 桌面更新清单接口已合入本地 `feat/porta-integration-1215` 分支并单测通过，尚未替换线上 `api.hlhaya.cn` 生产二进制（官网与桌面更新器当前优先走同源静态清单与 GitHub Releases 兜底）。具体验证项与证据见 [验证记录](verification.md)。

## 2026-12-15 · 官方模型广场

- 主窗口新增受限的 `window.porta.plaza`。界面接线、站点授权、分组与结算契约见[046](specs/046-plaza.md)。在站点确认前保留旧界面。用户登录并选组和模型后才发送，不引导创建密钥。
- 站点样例放在 integrations/hlhaya，未提交到网站工程，未部署。保持桌面版本独立，当前版本仍为 3.2.0-rc1。具体回归和限制见[验证记录](verification.md)。

## 2026-12-14 · 前端协作与贡献验收

- 现有启动令牌修正、测试和上一轮交接增量已单独保存于 07335d3。后续前端改动以当前仓为准。旧的 043 工作树保留隔离。
- 界面负责人从[界面交接](frontend-handoff.md)选择单个路径，在现有组件、主题和受控客户端范围内推进。不要以视觉调整为由变更身份、账单、存储、公共类型或宿主权限。
- 维护者按[贡献验收](../CONTRIBUTING.md)分流 Issue 和复核 PR。新增工作流及模板只在本地准备，没有创建远端规则或公开项目。

## 2026-12-14 · 3.2.0-rc1 个人记录与官方对话

- Windows 主窗口的时钟入口切换本机记录与 hlhaya，官方密钥仅交给主进程调用固定服务。授权状态在内存中，退出、页面销毁、切换和渲染进程中断会取消旧任务。关闭个人记录面板清除临时对话，收起应用到托盘不会退出。
- 保持 043 原型隔离，不启用旧账号代理、自动签发或 CLI 同步。当前按个人密钥授权，浏览器登录仍需站点提供受限授权码和设备撤销。范围与恢复步骤见 [045](specs/045-personal.md)。
- 预览包独立资料目录，尚未发布。测试包含本机原有的 Web 连接存储修正，这些改动与旧交接记录继续单独保留。AOCI 需后续更新索引。上线前补独立审查、受控账号联调和签名。

## 2026-12-14 · 桌面与移动仓分开维护

- 本仓继续维护桌面、Web、Core 与现有工具链，Windows 版本未变。移动仓位于同级 [hlhaya_porta_mobile](../../hlhaya_porta_mobile/README.md)，Android 和 iOS 共用该仓。只在本地创建，无移动端远端。两仓各自维护提交和发布，桌面运行与构建均无需移动仓。
- 移出的是此前新增且未纳入 Git 的 14 个 Android 文件，迁移前后逐个核对了 SHA-256。移动仓从自身的 artwork 读取图标。新版 Android 0.2.0 以对话为首页，模型服务、用量与连接电脑入口在侧栏设置。iOS 处于 SwiftUI 源码初版，尚未在 Xcode 构建。
- 手机端后续在 [移动验收记录](../../hlhaya_porta_mobile/docs/verification.md) 维护。旧版 APK 保留，覆盖安装已测。没有更换桌面包或操作 043 工作树。

## 2026-12-13 · 全端接手与 Android 0.1.0 本机测试

- 主仓基线 `main@360804f`，开场干净。Windows 恢复基线仍为 3.1.0。本轮接手工程、前端与桌面，手机端先支持独立直连，再沿用 023 远程审批桥。用户说明和构建入口见 [Android 说明](../../hlhaya_porta_mobile/android/README.md)，验收见 [验证记录](verification.md)。
- Web 连接配置改为仅记模式和简单源地址。旧令牌在读取时清理，改地址、切回预览和刷新后需重新输入。既有安装器未重打。
- 043 仍在 `F:\hlhaya_porta-worktrees\feat-026-comfyui-media-spine` 的 `feat/043-hlhaya-station`。原有 25 个修改文件和 11 个未跟踪文件未改动、未合入。只检出分支无法恢复该工作。先解决 `station-service.ts` 的代理明文存储与同步失败恢复，再补六个客户端分别验收、钱包分项失败提示及完整回归。旧任务单里的全端结论不能直接作为验收。
- 本轮未推送、发布、覆盖用户安装或访问付费服务。没有独立上下文复审。大仓按源码核对，AOCI 服务绑定的是工具目录，项目索引待正确绑定后维护。下方 3.1.0 内容保留为历史记录。

> **当前基线（2026-12-10 · 3.1.0 正式离线安装器封版 · 含 Stage 042）**
> - **最新验证基线**：`042` 全八包 **327/327** 通过（`contracts` 3、`relay-gateway` 40、`media-channels` 16、`capability-bus` 57、`core` 123、`desktop` 43、`web` 37、`cli` 8），`vite build` 零 `> 500 kB` 分块告警（`CodeMirrorEditor` `346.93 kB`），`impeccable detect` 返回 `[]`，`L2 -MaxFileLines 800` `PASS=9, WARN=0, FAIL=0`，`0 electron.exe` 残留；`3.1.0` 离线安装器 `hlhaya-porta-3.1.0-setup-x64.exe`（`234,083,566` 字节，SHA-256 `1c258d5d8402146f677e414e21a2df800d67cee3ff109d60b016c2be91163feb`，`1,830` 载荷）净室三轮冷启动可操作耗时 **7.746s / 8.108s / 10.194s**（托盘中位内存 `587.5 / 575.1 / 580.0 MiB`）验收全绿。
> - **后续推荐优先级**：真实安装使用（dogfooding）收集真实中转站/文档解析/交互高频痛点并逐项打磨、以及云端增量更新与多工作区协同体验增强。

## 042 · 本地富文档解析与受控 `web_fetch` 网页提取

完成 `042` 阶段零新增外部运行时 npm 依赖的本地富文档解析（PDF/DOCX/XLSX/PPTX/HTML/CSV/TSV）与受控 `web_fetch` 网页提取全栈闭环，见 [规格 042](specs/042-local-doc-parser-and-web-fetch.md)：

- **纯 TS 富文档解析与防注入 Markdown 提取**（`contracts/html-markdown.ts`、`contracts/error-catalog.ts`、`capability-bus/document-parser.ts`、`capability-bus/index.ts`）：线性 `indexOf` 扫描实现抗 ReDoS HTML->Markdown 与 CSV/TSV 表格转换，纯 Node `node:zlib` 落地 ZIP-bomb 防护 OOXML（DOCX/XLSX/PPTX，覆盖路径穿越、`512` 条目、`8 MiB/16 MiB` 与 `100x` 双端比例上限）及 PDF 1.7 `FlateDecode` + `ToUnicode` CMap 提取（含扫描件识别）；新增 `parse_document` 与 `web_fetch` 至 `deferred` 工具集（维持默认 eager 工具数 `<= 16`），在 `search_capabilities` 与执行门禁联动 Safe Mode 过滤并包裹 `[EXTERNAL_WEB_CONTENT ...]` 防注入隔离框。
- **受控外网抓取与 SSRF 纵深防御**（`relay-gateway/src/{preset-network,web-fetch,index}.ts`）：复用受管代理/DNS/TLS 固定原语实现 `fetchWebPage` 与 `validateWebFetchUrl`，拦截回环、私网、单标签域名与账密 URL，手控 `<= 3` 跳重定向（禁止 `https->http` 降级），兼容 `gb18030`/`utf-8` 解码、`2 MiB` HTML 与 `6 MiB` PDF 上界及凭据脱敏；Core/Agent `ArenaService` 双层阻断 `web_fetch`。
- **知识库网页摘录、聊天 8 MiB 富文档与桌面/Web 对齐**（`core/src/{knowledge-chunker,knowledge-vault,knowledge-schema,attachment-service,phase4-routes}.ts`、`desktop/src/{knowledge-bridge,host}.ts`、`desktop/assets/preload.cjs`、`web/src/`）：知识库增量索引支持富文档并新增 `POST /api/knowledge/import-url` 与 `sync()` 下的 `web/` 快照保留；聊天附件扩充 `<= 8 MiB` Base64 解析（`12 MiB` 路由载荷与 UTF-8 严格校验）；桌面窄桥新增 `knowledgeImportUrl`（`60s` 超时、`175` 项 `window.porta` 白名单）及前端 URL 入库面板、角标与格式提示。

## 041 · 全仓自我审计问题修复、性能优化与安全交互加固

完成 `041` 阶段跨 `contracts` / `relay-gateway` / `core` / `desktop` / `web` 全仓深水区审计修复与优化，见 [规格 041](specs/041-self-audit-hardening-and-optimization.md)：

- **网络代理与错误归因加固**（`contracts/error-catalog.ts`、`relay-gateway/src/{proxy-transport,preset-network,embeddings,balance,index,stream}.ts`）：修复 SOCKS5 IPv6 `ATYP=0x04` 16 字节地址编码、HTTP `407` 与 SOCKS5 鉴权失败统一抛出 `PROXY_AUTH_FAILED`、`openProxiedConnection` 先 `tls.connect` 再 `resume()` 与取消前置检查、`connectRawToProxy` 对端优雅断开防挂死及大小写 `Content-Encoding` 解压；`embeddings`/`balance`/`connectivity` 全量打通 `proxyUrl` 与受管 SSRF 固定，为 `embeddings` 增设 `16 MiB` `boundedJson` 上限（映射 `CATALOG_TOO_LARGE -> EMBEDDING_RESPONSE_LIMIT`），`RelayGateway.invoke` 透传代理/重定向 `PresetFault` 并在非路由组错误路径显式 cancel 响应流；全协议 `flushDone` 空工具参数统一归一化为 `"{}"`；`extractPortaErrorCode` 补齐 13 个运行态错误码并修复 `UPSTREAM_HTTP_(\d{3})` 与单位后缀数字误匹配。
- **Core 流式内存优化、SSE 防漏与测试并发治理**（`core/src/{usage-ledger,arena-service,tool-loop}.ts`、`core/package.json`）：`UsageLedger.cacheSavings` 改用基于 `idx_usage_created` 索引的流式 `stmt.iterate()` O(1) 堆内存单次解析（`5200` 条聚合实测 `27.02ms < 80ms`），按行容错解析自定义费率并移除未定价模型虚构 `gpt-5.4` 美元兜底；`ArenaService.subscribeGroup` 初始快照超限销毁即退出不挂 `keepalive` 定时器，候选文本落库按 `150ms / 1024 字符` 节流；`persist()` 限制 `SQLITE_BUSY` 最多 60 次重试；Windows 端 `core` 测试并发由 `6` 调优至 `2` 消除多工作树争用超时。
- **桌面脱敏、容错与无会话支持包**（`desktop/src/{host,rolling-log,support-bundle,core-supervisor,bridge}.ts`、`contracts/desktop.ts`）：透传 `all_proxy`、延长 Arena `/wait` 与 `swipe` 超时至 `120s`、`stderrBuf` 限制 `64 KiB`、Windows `EBUSY` 轮转超 2 倍自动截零；脱敏覆盖 `Basic`、`porta-gw-*`、带引号 `HLHAYA_PORTA_*`、`?key=` 与 `scheme://token@host`，`readRedactedLogTail` 保留超长单行尾部并支持回溯 `.1` 轮转日志；支持无活动 `sessionId` 直接导出完整支持包。
- **Web 错误呈现、命令面板与编辑器交互精修**（`web/src/`）：`useChatWorkspace`、`useArenaSession`、`LiveExtensions`、`DiagnosticsPanel` 全量接入 `formatPortaErrorMessage`，修复 Arena 开局失败误清输入并为工具徽标建立会话切换重置与 64 条上限；`CommandPalette` 补齐快速引导/诊断支持包命令、`aria-activedescendant`、视口安全滚动与全局 `Escape`；`OnboardingModal` 支持背景关闭与准确代理文案；消除 `PreviewEditorPane` 重复 Diff 渲染与双 `Ctrl+S` 监听，修复 `ProblemsBar` 未扫描态提示。

## 039 · 引用查找、工作区诊断、内联 AI Diff 审批与问题面板

完成 `039` 阶段核心 Coding IDE 能力扩展与受控审批体验升级，见 [规格 039](specs/039-inline-ai-diff-and-editor-diagnostics.md)：

- **跨仓只读引用查找与受控 `tsc` + JSON 诊断**（`contracts/workspace-files.ts`、`capability-bus/workspace-diagnostics.ts`、`capability-bus/index.ts`、`core/{file-inputs,workspace-files,index}.ts`）：`findWorkspaceReferences` 使用 `ws.readBytes` 与标识符边界精确检索引用并标注声明行；`collectWorkspaceDiagnostics` 提供 JSON 错行定位与受控本地 `tsc --noEmit --pretty false` 扫描（强制白名单 `buildSanitizedTscEnv` 零令牌透传、`realpath` 仓内 containment 校验、`this.store.extensionSettings.safe() || bus.isSafeMode()` Safe Mode 阻断、HTTP 关闭 `AbortSignal` 联动中止及 `host.ts` 75s `slowRead` 时限对齐）；同时向 Agent 暴露 eager 只读工具 `find_references` 与 `workspace_diagnostics`。
- **桌面/Web 通信与内联 AI Diff / 可折叠问题栏**（`contracts/desktop.ts`、`desktop/session-bridge.ts`、`preload.cjs`、`electron-runner.mjs`、`web/shared/workspace-client.ts`、`PreviewEditorPane.tsx`、`InlineDiffReviewPane.tsx`、`ProblemsBar.tsx`、`WorkspaceDock.tsx`）：对齐 174 项 `window.porta` 键白名单；懒加载 `InlineDiffReviewPane` 直接在文件编辑区呈现分块 Diff 并支持原地批准/拒绝（短轮询 `getApproval` 确认落盘终态且防旧 `pendingProposal` 回落）；`ProblemsBar` 支持手动点击「运行诊断」及按 `workspaceId` 隔离重置，点击诊断行直达对应文件行号。

## 038 · 错误归因清单、脱敏支持包、三步引导与暗色自定义主题 `--cm-*` 修复

完成 `038` 阶段商业分发体验与排查基础建设，见 [规格 038](specs/038-onboarding-diagnostics-and-user-errors.md)：

- **统一错误归因与脱敏兜底**（`contracts/error-catalog.ts`、`contracts/index.ts`、`web/shared/error-presenter.ts`）：`extractPortaErrorCode` 与 `describePortaError` 覆盖 30 余类鉴权/代理/限流/前像冲突/工作区越界/Core 崩溃熔断码并输出中文归因与引导动作，`sanitizeText` 同步清理 URL `user:pass@`、独立 `Bearer`/`Basic` 令牌、`HLHAYA_PORTA_*` 环境变量与 `redactSecrets` 模式；已接入 `DiagnosticsPanel.tsx` 与 `OnboardingModal.tsx`。
- **桌面端完整脱敏支持包**（`contracts/desktop.ts`、`desktop/support-bundle.ts`、`host.ts`、`bridge.ts`、`preload.cjs`、`electron-runner.mjs`、`DiagnosticsPanel.tsx`）：在保留 `exportDiagnostics` 与 `本地诊断包` 文案完全兼容前提下新增 `exportSupportBundle`（单一 `exporting` 门禁），通过 `fh.stat()` 无 TOCTOU 读取 `host.log` 尾部并按字段键名与循环引用防护双重脱敏，结合版本、受信任工作区数、Core 重启统计与诊断/健康载荷打包为 `porta-support-bundle/v1`（`<= 2 MiB` 原子写入）。
- **按需三步快速引导与暗色自定义 `--cm-*` 修复**（`web/shared/OnboardingModal.tsx`、`ShellRail.tsx`、`App.tsx`、`theme/tokens.ts`、`workspace-dock.css`）：`OnboardingModal` 懒加载并默认关闭，由左下角「快速引导」触发覆盖连接检测、渠道密钥与代理跳转、工作区授权三步检查；`applyThemeToDocument` 写入 `data-term-scheme` 使暗色自定义主题命中深色 `--cm-*` 变量且浅色自定义不被系统深色偏好覆盖。

## 037 · 出站代理传输（HTTP CONNECT / SOCKS5）、上游流式兼容矩阵与桌面端日志自愈

完成 `037` 阶段出站代理隧道支持、真实中转站常见异常流式兼容及桌面宿主脱敏滚动日志与 Core 崩溃限流自愈，见 [规格 037](specs/037-proxy-upstream-compat-and-resilience.md)：

- **纯 Node 出站代理与凭据隔离**（`contracts/relay.ts`、`relay-gateway/src/{config,proxy-transport,preset-network,index}.ts`）：`RelayChannelConfig` 新增校验后可选 `proxyUrl`（`http/https/socks5/socks5h`，`describeChannels` 经 `maskProxyUrl` 剥离密码）；`resolveProxyUrl` 严格保留 `localhost`/`127.0.0.1`/`::1` 直连与 `NO_PROXY` 旁路并按 `channel > HLHAYA_PORTA_PROXY > HTTPS_PROXY/HTTP_PROXY` 优先选用；支持 HTTP `CONNECT`（含 Basic `Proxy-Authorization`）及 SOCKS5 RFC 1928/1929，经独立单次 `Agent.createConnection` + `socket.resume()` 接入 `fetchRelay`，无损保留 `WriteGate` 与 `AbortSignal`。
- **上游 `new-api` / `one-api` 流式兼容矩阵**（`relay-gateway/src/{stream,index}.ts`）：忽略纯空白 `data:` 心跳帧；从 HTTP 200 SSE 内嵌 `error` 提取 `429/500/502/503/504`、`overloaded_error` 与 `rate_limit` 状态码驱动首字前故障切换；兼容 `delta.reasoning` 与 `<think>` 前导空白；为携带 `finish_reason` 的规范无 `[DONE]` EOF 提供 `finalizeOnEof()` 正常结算（无 `finish_reason` 仍判 `PREMATURE_EOF`）。
- **桌面端脱敏滚动日志与 Core 限流自愈**（`apps/desktop/src/{rolling-log,core-supervisor,host}.ts`）：新增 `redactLogLine` 脱敏、`createRollingLogger`（`2 MiB × 3` 滚动 `{dataDir}/logs/host.log`）、代理环境变量白名单透传，以及 `CoreRestartBudget`（60s 内最多 3 次自动拉起并重放动态工作区授权）。

## 036 · RAG 大库 ANN LSH 索引与代码分块、FFmpeg 硬字幕烧录及 Studio Pro 增强

完成 `036` 阶段本地知识库高基数检索加速、代码结构感知切块、FFmpeg 画面内硬字幕烧录与创作工坊时间线/抠图增强改造，见 [规格 036](specs/036-rag-ann-and-studio-pro.md)：

- **RAG 4×8-bit SimHash Multi-Probe ANN 与代码分块**（`contracts/knowledge.ts`、`core/knowledge-ann.ts`、`knowledge-schema.ts`、`knowledge-chunker.ts`、`knowledge-vault.ts`）：新增 `knowledge_ann_buckets` 分桶表与 `indexStrategy?: 'exact' | 'ann-lsh' | 'bm25'`；增量同步实时落桶，升级旧库时按缺失分块 `NOT EXISTS` 精准懒回填；当已嵌分块 `> 256` 时先跨全 4 表精确桶再 1-bit Hamming 多探测召回候选集并精确重排（`<= 256` 走精确扫描，空命中自动回退）；`chunkDocumentText` 支持 `.ts/.py/.go/.rs` 等代码花括号/顶层缩进感知分块并保留密钥脱敏。
- **FFmpeg 硬字幕像素烧录与 Studio Pro**（`contracts/timeline.ts`、`core/timeline-routes.ts`、`core/ffmpeg-service.ts`、`web/zones/studio/`）：新增 `hard_burn_in` 模式并通过 libass `subtitles` 滤镜（有配音时并入 `filter_complex` `[0:v]...[vout]`）重编码烧录像素且不挂载 `mov_text` 软字幕流；`TimelineTracksBar.tsx` / `TimelineWorkspace.tsx` 新增 `pointerXToPlayheadSec` / `findActiveCaption`、标尺指针与键盘 `slider` 拖拽及实时字幕预监窗；`pixelCutTools.ts` 新增带 Border 采样 + 3×3 Sobel 边缘护栏与去白边色彩净化的 `smartEdgeMatteRgba` / `smartEdgeMatteToPng` 接入画廊抠图并完整保留 `floodFillMatteRgba` 兼容导出。

## 035 · 酒馆动态拼装、桌面端消息编辑与 Swipe、真 SSE 竞技场

完成 `035` 阶段酒馆拼装链路彻底净化、桌面端消息编辑/多版本 Swipe 持久化与多模同屏竞技场真 SSE 流式与只读工具协同改造，见 [规格 035](specs/035-tavern-assembly-and-arena-sse.md)：

- **酒馆动态拼装与真 `@Depth N` 消息插槽**（`contracts/arena.ts`、`lorebook-engine.ts`、`relay-gateway/request.ts`、`core/tool-loop.ts`、`web/tavernTypes.ts`、`ChatZone.tsx`）：新增 `TurnPromptContext`（`systemPrefix`、`depthInjections`、`assistantPrefill`、`temperature`）与纯函数 `applyDepthInjections`；非 mock 模式下 `ChatZone` 直接发送干净原文 + `buildTavernTurnContext`，彻底移除 `[TAVERN_MODE]` 信封重复落库；`makeRequest` 仅提升非 `depth-inj-` 前缀的 `system` 消息至顶层系统提示词，确保四协议（`openai-chat` / `openai-responses` / `anthropic-messages` / `gemini-native`）精确保留 `@Depth N` 插入槽位且 `codex-app-server` 拦截 `promptContext`。
- **桌面端消息编辑与多版本 Swipe**（`core/message-swipes.ts`、`session-workbench.ts`、`store.ts`、`turn-routes.ts`、`desktop/session-bridge.ts`、`preload.cjs`、`MessageStream.tsx`、`useChatWorkspace.ts`）：新增独立 `message_swipes` 表（保持 `messages` 6 列物理结构兼容全仓既有写入，`purge` 同步级联清理）与 `editSessionMessage` / `swipeSessionMessage`（支持 `prev | next | select | regenerate`，单消息上限 `20` 版本，同步更新 `arena_candidates.text` 与 FTS5 全文索引）；前端消息流新增内联编辑持久化、「重写」与 `‹ k/N ›` 翻页器。
- **竞技场真 SSE 流与只读工具协同**（`core/arena-service.ts`、`turn-routes.ts`、`desktop/studio-bridge.ts`、`bridge.ts`、`host.ts`、`web/studio-client.ts`、`useArenaSession.ts`、`ArenaComparisonRow.tsx`）：新增 `/api/sessions/:sid/arena/:groupId/events` 真 SSE（绕过 `activeFileRequests`，单组 `8` 路上限、`256 KiB` 写水位保护、`close()` 全量回收）与 `/cancel`；`ArenaService` 支持最多 `6` 步非 `mcp_` 只读工具迭代并严拒写提案（`ARENA_READ_ONLY_TOOLS`）与持久化 `tool_steps`；桌面与前端淘汰 180ms 轮询并固定 `refreshSessionRef` 防止组件重渲染打断 SSE 流。

## 034 · CodeMirror 6 懒加载代码编辑器与验证台受控交互式流式终端

经用户确认方案 `1a2a`，按零原生依赖与受控安全边界完成右侧工作台两大核心体验升级，见 [规格 034](specs/034-codemirror6-and-interactive-terminal.md)：

- **1A（`CodeMirror 6` 懒加载代码编辑器）**：引入纯 JS MIT `CodeMirror 6` 套件（`@codemirror/{state,view,commands,language,search}`、`@lezer/highlight` 及 JS/TS/JSON/CSS/HTML/Markdown/Python/Rust/SQL 八套语法解析器），并在 `THIRD_PARTY_NOTICES.md`、`docs/ACKNOWLEDGMENTS.md`、`docs/reuse-registry.md` 与 `AcknowledgmentsModal.tsx` 同步四端 MIT 致谢；`PreviewEditorPane.tsx` 在草稿模式下通过 `React.lazy(() => import("./CodeMirrorEditor"))`（独立分块 `346.91 kB`，主包维持 `318.04 kB`）与 `codemirror-languages.ts` 按文件扩展名按需动态加载语法模块；完整对齐 Porta 日/夜/跟随系统 CSS 变量令牌（`--cm-*`）并提供行号槽、代码折叠、括号匹配、`Ctrl+F/H` 检索替换、`Ctrl+S` 精确保存与状态栏坐标，同时无损保留只读 `.wd-code-lines`  clickable 选区引用与 `1 MiB` / 冲突保护契约。
- **2A（验证台受控交互式流式终端，零 `node-pty` 原生依赖）**：
  - **受控流式底座**（`capability-bus/check-runner.ts`、`process.ts`、`apps/desktop/src/host.ts`）：新增 `RollingTextWindow`（`256 KiB` = `64 KiB` 头 + `192 KiB` 尾滚动窗口）、`interactive` 模式 `stdin` 写入（`16 KiB` 上限、`\x03` 触发进程树级中止 `killProcessTree`、脱敏输入回显）与 `EOF`（`closeStdin`），实现提取 SGR 偏移后按行/全文脱敏并回嵌安全 SGR 序列与闭合重置的 `sanitizeAnsiSgrOnly`（严密阻断凭据紧邻 `\x1b[...m` 末尾 `m` 的词边界绕过），并在 `host.ts`、`check-runner.ts`、`process.ts` 补齐 Windows `PATHEXT` / `COMSPEC` 透传与兜底，解决无控制台宿主下 PowerShell `NonInteractive -Command` 静默早退缺陷。
  - **服务、IPC 桥接与终端 UI**（`core/check-service.ts`、`core/index.ts`、`desktop/check-bridge.ts`、`preload.cjs`、`TerminalInputBar.tsx`、`CheckRunnerPane.tsx`、`ansi-render.ts`）：`CheckService` 新增 `/terminal`、`/runs/:runId/stdin` 与 `/runs/:runId/events` SSE 实时流（位于 `activeFileRequests` 之前不阻塞关闭，含 `8` 路流上限、`256 KiB` 写高水位断流保护与 `close()` 全量回收），严格执行授权 `cwd` 越界校验、`Safe Mode` 阻断（`409 SAFE_MODE`）及高危关键字二次确认门禁（`409 HIGH_RISK_CONFIRMATION_REQUIRED`）；前端 `CheckRunnerPane.tsx` 弃用 150ms 轮询改用 SSE 推送与 `appendCapped` 同等滚动截断，并用纯净 `<span className="ansi-*">` 渲染 16 色/修饰样式（零 `dangerouslySetInnerHTML`，零原始 `\x1b[` 泄露）。

## 032–033 · 模块治理松绑、前端代码分割与工业级 Coding Agent 核心引擎

完成紧贴严厉审计后的第一阶段治理重构与 Agent 核心能力跃迁，未提前引入 Stage 034 外部编辑器/PTY 重型依赖：

- **Stage 032（分级行限、包装清理、Prop 分组与前端分割）**：将 `AGENTS.md` 与 `docs/standards.md` 升级为「推荐 ≤ 500 / L2 软警戒 800（`-MaxFileLines 800`）/ 硬上限 1,000」分级规范，确立 [ADR-0004](adr/0004-relaxed-module-size-and-coding-agent-core.md) 与 [规格 032–033](specs/032-standards-and-coding-agent-core.md)（含 `032–037` 长程整改总图）。直接从 `@hlhaya-porta/contracts` 导入与重导出，删除 `packages/core/src/{diff-hunks,lorebook-engine,tweaks-html,v3-exports}.ts` 4 个无实质逻辑的纯透传包装文件；将 `ChatZone -> ChatComposer` 40+ 扁平 Props 收敛为 `session / draft / attachments / contextMenu / actions` 五个语义对象；在 `App.tsx` 与 `StudioZone.tsx` 对非首屏工作区、重型视图与弹窗实施 `React.lazy` 懒加载并配 `ZoneErrorBoundary.tsx` 错误边界，同时在 `zone-bus.ts` 新增带 10s TTL 的一次性黏性命令队列（`dispatchZoneCommand / subscribeZoneCommand`），修复 `CommandPalette` 切向懒加载工作区时的异步挂载丢事件竞态，Vite 主包体积由 `666.88 kB` 降至 `316.67 kB`（0 条 `> 500 kB` 告警）。
- **Stage 033（工业级 Coding Agent 核心）**：
  - **补丁与删除原子引擎**（`patch-engine.ts`、`workspace.ts`、`workspace-changeset.ts`、`file-data.ts`、`file-ledger.ts`）：单文件文本限额由 `128 KiB` 升至 `1 MiB`（`1024 * 1024`），`read_file` 单次窗口升至 `800` 行 / `46,000` 字符，`preview()` 升级为多 Hunk LCS 最小化 unified diff 预览；新增局部精确补丁工具 `edit_file`（支持 `replaceAll`、CRLF/BOM 保留与 `TARGET_NOT_FOUND` 相近行号 / `AMBIGUOUS_TARGET` / `OVERLAPPING_EDITS` / `NO_CHANGE` 诊断）与可审批安全删文件工具 `delete_file`（备份 blob 并支持经 `FileLedger` 与 `/undoFile` 字节级撤回）；`propose_changeset` 扩至 `2–24` 个文件且支持局部变量、新建、整文覆盖与删除混编，并在中途失败逆序回滚时通过 `onRollback` + `FileLedger.markRolledBack` 精确冲销账本为 `'unapplied'`（杜绝重启误翻为 `'applied'`）。
  - **全景搜仓与 Git 侦察**（`workspace-search.ts`、`workspace-symbols.ts`、`git.ts`）：新增 `find_files`（Git 仓走 `ls-files --exclude-standard` 遵守 `.gitignore`，上限 `10,000`）、`grep_search`（目录与单文件支持、安全正则 ReDoS 拦截 `UNSAFE_REGEX`、`.env` 隔离、每行 `redactSecrets` 脱敏、`8` 并发与 `10s` 总限时）、递归 `list_directory`（`maxDepth 1..3`）、`search_symbols`（`5,000` 文件扫描与 `enum`/`trait`/`impl`/方法提取）及 `git_status` / `git_diff`。
  - **受控临时命令与强鲁棒 `ToolLoop`**（`process.ts`、`capability-bus/index.ts`、`tool-loop.ts`、`workflow-store.ts`、`ApprovalList.tsx`）：常驻 `eager` 工具预算适度放宽至 `≤ 16`（覆盖 14 项核心原语），新增 `propose_command`（`Safe Mode` 在目录/执行/应用三段强拒、防篡改 `COMMAND_TAMPERED`、风险标注 `riskHints`、`16 KiB` 头 + `48 KiB` 尾滚动截断及 ANSI/密钥清洗和诊断 `anchors` 提取）；`ToolLoop` 默认步数由 `8` 升至 `32`（`maxSteps 1..40` 可配），对连续只读工具启用 `6` 路并发并严格保序回传，写与审批工具守栅栏串行，失败工具注入字段级修复建议并设 `3` 次提醒 / `5` 次 `TOOL_LOOP_STALLED` 防死循环熔断；待决 Stage 034 重量级依赖（CodeMirror 6 与原生 PTY）保留给用户确认后推进。

## 031 · 对话多模同屏竞技场、高阶世界书、逐块 Diff 审阅、网关缓存热力看板与 `3.0.0` 正式封版

完成 Porta 3.0 最后一阶段旗舰能力收口、高负载规模性能基准压测与 Windows x64 `3.0.0` 安装器/便携版净室封版。

- `arena-service.ts`、`turn-routes.ts`、`useArenaSession.ts` 与 `ArenaComparisonRow.tsx` 复用会话谱系树（`commit_state` 扩展 `arena_candidate / arena_archived`），在共享 `Switchboard` 预算保护下支持 `2–3` 路模型并行流式竞速、单列故障互不拖垮、一键「采纳为主线回复」写入正史上下文及落选平行分支折叠回看与分叉（`Store.fork` 自动剔除同组其余候选列）。
- `lorebook-engine.ts` 与 `LorebookEditorPanel.tsx` 纯 TypeScript 独立实现分组栈防 ReDoS 安全正则校验（风险表达式自动降级字面量子串）、`visitedIds` + `maxDepth = 3` 防环递归唤醒、`before_char / after_char / @Depth N` + `Author's Note` 精确插入、`priorityOrder` Token 预算裁剪与气泡纯前端 `applyDisplayRegexRules` 显示替换；`diff-hunks.ts` 与 `DiffHunkViewer.tsx` 支持从 `GitPatch` 反演前像并对未暂存改动执行带上下文漂移（`HUNK_CONTEXT_DRIFT`）及 SHA-256 前像双重校验的单 Hunk 精确退回并记入 `file-ledger`；`usage-ledger.ts` 与 `CacheSavingsHeatmap.tsx` 聚合 90 天调用与 Prompt 缓存命中省钱热力日历，全仓升级至 `3.0.0` 并同步四端致谢（`cherry-studio` Apache-2.0、`sub2api-cost-console` MIT、`CodexBar` MIT）。

## 030 · `DESIGN.md` 品牌设计契约、`HyperFrames` 确定性动效与 `Tweaks` 免重跑微调

打通工作区品牌设计契约自动注入、对话视觉工件零 Token 实时滑杆热微调与代码确定性逐帧合成 `MP4-as-chip` 动效芯片闭环。

- `design-contract.ts` 与 `hyperframes-routes.ts` 通过 `lstat + realpath` 安全核验授权工作区内的常规文件 `DESIGN.md` / `.porta/DESIGN.md`（拦截符号链接与目录越界，上限 `128KB`），提取品牌色板、字体栈、圆角与动效准则摘要（上限 `1,200` 字符）并自动注入会话系统提示词前缀；顶栏 `ChatHeaderBar.tsx` 显示「设计契约已生效」胶囊并支持一键预览色板或临时暂停注入。
- `tweaks-html.ts`、`ArtifactViewerPane.tsx` 与 `TweaksSidePanel.tsx` 对含 `porta-tweaks-manifest` 的动态 HTML 工件自动展开右侧五类微调控件，在严格保持不透明 `null` 源（`sandbox="allow-scripts"`，绝不含 `allow-same-origin`；普通静态 HTML 工件继续保持 `sandbox=""` 零脚本沙盒）下经 `requestAnimationFrame` 合批 `postMessage` 实时驱动 CSS 变量并支持原地固化回写；`offscreen-hyperframes.ts` 与 `hyperframes-service.ts` 在独立断网的 Electron 离屏渲染分区逐帧捕获 PNG 流直通内置 LGPL `ffmpeg.exe` `image2pipe` 产出 CAS `MP4-as-chip`，并同步更新四端致谢（`nexu-io/open-design` Apache-2.0、`heygen-com/hyperframes` Apache-2.0）。

## 029 · 跨区统一角色卡、漫剧分镜三轨时间线与内置 LGPL FFmpeg

打通「对话 · 故事模式」与「创作工坊」单真源角色与场景设定库（`personas` + `lorebook_entries`）、`@角色 / @场景` 全能多参考编译器，以及内置 Windows x64 LGPL-2.1 `ffmpeg.exe / ffprobe.exe` 尾帧续接与三轨时间线合片导出。

- `persona-store.ts` 与 `useTavernPersonaSync.ts` 将故事模式角色卡统一持久化至 Core SQLite（首次连接自动迁移本地缓存，离线预览态无损回退本地），严格执行客户隔离工作区边界；创作工坊左侧 `CastSidebarDrawer.tsx` 实时展示跨区角色并支持绑定主立绘、配音样本与 `visualAnchorPrompt`。
- `omni-compiler.ts` 按名称长度降序扫描 `@角色 / @场景` 令牌，去重拼装有序参考图槽位并自动分流视频首尾帧或全能多参考模式；`ensure-portable-ffmpeg.ps1` 与 `release-windows.ps1` 经 SHA-256 锁定内置 LGPL-2.1 `FFmpeg n9.1-7-gb19b76de55` 及对应提交源码包（强制阻断任何 `--enable-gpl` / `--enable-nonfree` 构建）；`ffmpeg-service.ts` 全程仅以 `execFile` 字符串数组调用受管 CAS 输入，完成 `-sseof -0.15` 高清尾帧提取与画面轨/配音轨/SRT 字幕轨 MP4 合片落盘，并同步更新四端致谢（FFmpeg LGPL-2.1、`LocalMiniDrama` MIT、`OpenCut` MIT）。

## 028 · 原生无限画布（Infinite Canvas）与前后端/MCP 共享 13 类语义操作

创作工坊「无限画布」子视图正式贯通，建立 Core SQLite 修订锁单真源（`studio_canvases` + `studio_canvas_ops_log`），由桌面前端手势交互与外部 `porta mcp-serve` Agent 协同共享同一套 13 类确定性语义操作契约。

- `canvas-ops.ts` 与 `canvas-store.ts` 纯函数实现全部 13 类操作（`add_node / move_nodes / resize_node / update_node_data / delete_nodes / connect_edge / disconnect_edge / group_nodes / ungroup_nodes / align_nodes / z_order / set_viewport / clear_canvas`）及精确逆操作栈 `inverseOps`，支持编组带动子卡世界坐标同步平移、删除编组框保留子卡不误删、`BEGIN IMMEDIATE` 事务下的 `baseRevision` 乐观并发锁（过期返回 `409 CANVAS_REVISION_CONFLICT`）及 `opBatchId` 幂等去重；`canvas-routes.ts` 提供 `/api/studio/canvas*`（含实时 SSE `canvas.updated` 广播与生成器节点连线拓扑汇聚执行）。
- `mcp-serve.ts` 与 `mcp-service.ts` 在绑定授权工作区时新增 `porta_canvas_read` 与 `porta_canvas_apply` 两项 MCP 工具（未绑仓仍严守 3 项只读/管理工具边界），强制校验工作区归属防止跨客户仓串读；前端 `InfiniteCanvasView.tsx` 落地视口光标中心缩放、AABB 视锥裁剪、三次贝塞尔连线、松手径向派生下游生成卡、100 步 Undo/Redo 与外部 MCP 实时同步，并更新四端致谢（含 `InvokeAI` Apache-2.0 径向派生交互启发）。

## 027 · 左轨五栏合一创作工坊、全域弹簧拖拽总线与快创画廊 3.0

左轨顶层导航精简合流为五项（`对话与谱系 Alt+1`、`Git 存档树 Alt+2`、`创作工坊 Alt+3`、`中转路由 Alt+4`、`扩展与记忆 Alt+5`），同时无损保留 `image-studio / video-studio` 向后兼容别名与 `LiveStudio` 确定性对账子页；打通跨区 380ms 弹簧拖放、Electron 原生文件拖出、快创画廊与像素工具链。

- `drag-bus.ts` 与 `ShellRail.tsx` 实现 `application/x-porta-entity` 全域拖拽数据总线与 380ms 弹簧进度环自动切页；`native-drag.ts` 在通过 `lstat + realpath` 严格核验目标位于 `StudioCas` 根目录且零符号链接越界后，安全暂存并调用 `webContents.startDrag` 拖出至外部桌面或剪辑软件；拖入 PNG 文件时自动嗅探 `tEXt` 块并分流 ComfyUI 动态参数表单、SillyTavern 角色卡立绘与普通参考图。
- `StudioZone.tsx`、`GalleryMasonry.tsx` 与 `StudioFloatingComposer.tsx` 落地三态快创画廊（默认视图，并预留 028 无限画布与 029 分镜时间线分段）：支持 `@图1..@图16` 自然语言提及与删图/置首自动重排、非 PNG 参考图自动转码入库 CAS、ComfyUI `.json` 配方解析、`SketchAnnotateModal` 引导箭头/框选/自由涂鸦 + 百分比坐标批注钉入库、`pixelCutTools.ts` 四邻域 BFS 连通域透明去底、`2×2 / 3×3` 宫格切分及按 `parentRefs` 血缘折叠的版本胶片条，并同步更新四端开源致谢（`basketikun/infinite-canvas` MIT、`Canvas-Chat` MIT、`FreeCanvas` Apache-2.0 与 `FrameRonin` 净室交互启发）。

## 026 · 统一媒体脊柱升级、ComfyUI 全血引擎与防呆参数吸附器

解除 `packages/media-channels` 单图与零参考图限制，打通 ComfyUI 动态工作流内省与实时潜空间预览、五大家族视频参数防呆吸附，以及声明式自定义 HTTP 生图接入，并同步更新四端开源致谢名录。

- `comfy-inspector.ts` 与 `comfy-ws.ts` 纯函数解析 ComfyUI PNG `tEXt`/`zTXt`/`iTXt`（`prompt` 与 `workflow` 块），按 `$expose` / `[暴露]` 或核心采样节点自动提取暴露控件并对 `/object_info` 输出缺失自定义节点与缺失权重模型清单；支持 `1..8` 张参考资产确定性上传（`/upload/image` 与 `/upload/mask`）、`1..8` 多候选 Batch 产物入库、`/interrupt` 秒停、`/free` 一键卸载显存，以及大端序 8 字节二进制潜空间预览帧解码（Type 1 / Type 4，经 Core 内存 SSE 限速 `<= 4fps` 转发，绝不写入 SQLite/CAS）。
- `video-snap.ts`（移植增强自 `nexu-io/open-design` Apache-2.0）按 `seedance / wan / veo / kling / generic` 自动规整时长、分辨率与尺寸枚举并记录 `snappedParamsNote`；`custom-http-image.ts`（吸收 `CookSleep/gpt_image_playground` MIT 思路）支持点路径同步/异步 HTTP 生图并强制执行私网/链路本地 SSRF 阻断；`StudioStore` 新增 `studio_recipes` 工作流配方表及 `/api/studio/comfy/*` 路由。

## 025 · 羽量级无框极简界面、跟随系统主题体系与酒馆开放格式及开源致谢

完成全站羽量级无框视觉重构、v3 日夜跟随系统 + 手动专属终端黑夜主题体系、对话区「工程 | 纯聊 · 故事」双模工作台、SillyTavern 开放角色卡/世界书无损导入导出，以及仓库级与应用内双端开源致谢名录。

- `tokens.ts` 升级至 v3：默认 `mode = "system"` 自动按系统色系映射「温润书页 · 日」（`#f8f6f0`）与「现代云白 · 夜」（`#131417`），左轨日常轮换与系统监听绝不自动进入「终端黑夜模式」（`terminal-night` `#0a0e0c`），仅允许在外观抽屉或命令面板手动开启。
- `stAdapter.ts` 与 `tavernSessionBridge.ts` 纯本地无损解析 Character Card V1/V2/V3 JSON、PNG `tEXt`（`chara`/`ccv3`）、独立世界书与预设链（自动跳过越狱标识槽位），支持开场白宏展开、跨分区持久保留、`[TAVERN_MODE]` 信封剥离及 V2 角色卡双向无损导出导入。

## 024 · 全栈高负载压测、键盘流精修与 Windows `2.0.0` 旗舰发布

完成 SQLite 高频查询复合索引（`idx_sessions_list`、`idx_usage_created`）与 `MessageStream` 长会话尾部窗口化分页（默认渲染最近 `120` 条并在检索命中旧节点时自动扩容定位）；`Ctrl+K` 全局命令面板补齐验证台、产物预览舱、回收站、CLI Profile、批量回归对比、项目知识库与远程通知审批桥直达动作；`porta` CLI 新增 `doctor` 只读诊断与 `switch` 快捷切换别名；全仓版本号统一升至 `2.0.0` 并产出 Windows 离线安装包与便携目录。

## 023 · 桌面超壳（托盘秒切 Profile / 速问小窗）与受控远程通知审批桥

桌面宿主升级系统托盘二级菜单与轻量速问悬浮小窗，并在 `扩展与记忆` 顶栏新增默认关闭、零入站端口的受控远程通知与审批桥弹窗。

- `installTray` 在完整保留首项运行状态文案、`打开` 与 `退出` 既有契约的前提下，新增「切换 CLI Profile」二级菜单（后台执行预检与应用）、一键「解除全部上游冷却」及「打开速问小窗」；`QuickAskBar` 独立小窗复用沙盒与断网策略，支持单框流式速问及一键收起小窗并在主工作台定位展开该会话。
- `RemoteBridgeService` 严格校验仅允许 `https://` 或本机回环模拟地址，Bot 凭据经 `Vault`（`remote-bridge/bot`）以 Windows DPAPI 加密保存；采用 6 位 5 分钟有效一次性配对码绑定唯一 `chatId`，未配对消息静默丢弃并写入 `remote_bridge_audit`；远程 `/approve <id> <code>` 执行前实时重核磁盘文件前像 `sha256`、6 位前像派生确认码、单次消费状态与 Safe Mode 开关。

## 022 · 多阶段受控研发流水线与回归评测沙盒

对话协作抽屉新增「多阶段流水线」五阶段编排面板（`规划拆解 → 工程改码 → 018 受控检查门禁 → 独立只读审查 → 汇总交付`），中转路由顶栏新增按需弹出的「批量回归对比」评测沙盒。

- `PipelineService` 冻结 `contractPaths` 初始 `sha256` 基线并拒绝将只读契约列入可写目标文件，任一阶段前核验契约无漂移（否则以 `CONTRACT_DRIFT` 安全挂起）且调用次数/美元花费未超硬上限（否则以 `BUDGET_EXCEEDED` 安全挂起）；工程改码经 `FileLedger.mutate` 落盘，检查非零退出或独立审查返回 `rework` 时自动附带脱敏错误摘要进入下一轮返工，审查通过后锁定 `deliverySha256` 与 Git `baseCommit`。
- `EvalService` 支持用 `2–10` 条本地断言用例（`mustInclude` 关键词与 `expectJsonKeys` 结构键）对双候选模型或 `group/<id>` 路由组执行回环对比，独立统计 `unknownUsageCount`（绝不按 `$0` 混入 `knownCostUsd`）并将评测报告持久化至 `eval_runs`。

## 021 · 本地混合检索项目知识库（Local Hybrid RAG Vault）

`扩展与记忆` 新增「项目知识库」主从双栏工作台，对话输入舱新增按需开启的「挂载知识库」开关，提供基于文件 `sha256` 增量的 SQLite FTS5 BM25 + 可选 Embedding 余弦重排双模检索与客户仓硬隔离保障。

- `scanAuthorizedFolders` 与 `chunkDocumentText` 在 `CapabilityBus` 授权边界内按 Markdown 标题层级与代码块切分受控文档，落库及向量化外发前统一执行 `redactSecrets` 脱敏，并基于 `(workspaceId, relativePath, sha256, embedSignature)` 跳过未改动文件避免重复计算。
- `KnowledgeVaultService` 复用 `MemoryService.boundContext` 强制隔离 `clientProjectIsolated: true` 客户仓分块与查询；未绑定向量渠道或向量端点异常时零报错自动降级至纯本地 FTS5 BM25；对话回合开启 `useKnowledgeVault` 时自动注入命中证据并持久化 `knowledgeCitations`，支持从消息流底部折叠证言一键点击打开右侧共享文件面板对应行。

## 020 · 图像与视频工作台 2.0（交互式蒙版画板、分镜故事板与对比检视）

图像与视频工作台在保持默认「单次创作」四项核心配方极简呼吸感的前提下，新增按需弹出的局部重绘 Canvas 蒙版画板、A/B 叠映/并排对比检视器，以及顶栏可切换的「分镜故事板」序列模式。

- `StudioV2Service.uploadMask`（`POST /api/media/masks`）对画布导出的 RGBA PNG 执行 `StudioCas` 真实魔数与 CRC 校验后去重入库，自动绑定底图 `style_ref` 父血缘并回填至配方 `参考图` 与 `蒙版` 字段。
- `StudioV2Service.getStoryboard / saveStoryboard / exportStoryboard` 按工作区持久化有序分镜格，读取时实时比对工作区文稿当前 `sha256` 与分镜绑定快照并在文稿修改后产出 `doc_changed` 漂移告警；支持从分镜文稿生成首帧图、一键流转生成对应分镜视频、连续预览整条分镜链，以及在防符号链接穿越校验后导出含完整 `lineage.json` 血缘清单与资产副本的归档子目录。

## 019 · 多模态视觉/文档输入与右侧受控 Artifact 预览舱

对话输入舱新增 `Ctrl+V` 截图粘贴、拖拽及低调附件挂载（`PNG / JPEG / WebP` 图像与 `.md / .txt / .json / .csv / .log` 文本参考文档）；`relay-gateway` 四大协议完整打通多模态图像出入站序列化；消息流与右侧 `WorkspaceDock` 新增严格隔离的 `产物预览` 沙盒。

- `AttachmentService` 复用 `inspectStudioAsset` 校验真实图像文件头签名与块 CRC（单图 ≤ 10 MiB、单轮 ≤ 4 张），去重存入 `StudioCas`，SQLite 仅保存轻量哈希引用并在模型调用前按需装填 Base64；文档附件拒绝含 `NUL` 的二进制内容，经 `redactSecrets` 脱敏后按 400 行 / 32 KiB 边界安全截断。
- `makeRequest` 与 `clientInput` 在 `openai-chat`、`openai-responses`、`anthropic-messages`、`gemini-native` 间无损映射多模态图像分片，纯文本消息保持原有线格式零回归。
- `ArtifactViewerPane` 对 HTML 原型、SVG、离线 Mermaid 矢量图及 Markdown 报告统一采用零脚本、无 `allow-same-origin` 的 `<iframe sandbox="">` 并前置注入 `default-src 'none'; script-src 'none'; connect-src 'none'` 严苛 CSP，在不放宽工作台宿主 `script-src 'self'` 的前提下 100% 阻断内嵌脚本运行、外网请求、`window.top.porta` 与本地存储读取。

## 018 · 工作区受控验证台与报错直达修复闭环

右侧按需展开的 `WorkspaceDock` 顶栏新增分段切换（`文件浏览 | 验证台`），允许在当前授权工作区内登记并运行显式批准的受控检查命令、实时流式查看脱敏干净输出、点击编译器报错定位芯片直跳源码行，并将失败摘要及受控源码选区一键送入对话完成修复闭环。

- `startControlledCheckProcess` 严守 `shell: false`、固定可执行文件绝对路径与纯净白名单环境变量，自动剥离 ANSI/OSC 终端控制序列并执行 `redactSecrets` 脱敏；手动中止、超时或守护进程退出时通过 `taskkill /t /f`（Windows）或进程组信号完整回收子进程树并等待进程彻底退出。
- `parseDiagnosticLocations` 统一解析 TypeScript `tsc`、Node Test / Vitest、ESLint、Python、Rust、Go 常见报错栈，将绝对或相对路径收敛校验至受控工作区内部并排除受保护文件（如 `.env`）与越界路径。
- `CheckService.buildFailureHandoff` 读取报错位置周边源码行并实时核算磁盘 `sha256` 组装 `WorkspaceSelection`，经 `CrossZoneAction`（`send_check_failure_to_chat`）自动切回对话区填入脱敏摘要与选区芯片；同时保留 `runAndWait` 供后续多阶段研发流水线直接作为检查门禁调用。

## 017 · 工作区智能上下文引擎与多文件原子变更集

聊天输入舱新增按需触发的 `@file / @symbol / @git` 上下文速引浮层与行首 `/` 指令模板菜单；工具循环与审批栏新增 `propose_changeset` 多文件原子变更集；已提交消息新增节点时间点回溯（Rewind）弹窗。

- `searchWorkspaceFiles` 与 `searchWorkspaceSymbols` 在受控目录边界内离线提取文件及函数、类、接口、类型和标题的精确行区间与原始字节 `sha256`；`@git:unstaged / @git:staged / @git:head` 先过滤受保护路径（如 `.env`）再经 `redactSecrets` 脱敏注入回合证据。
- `applyChangesetAtomically` 按规范路径字典序一次性锁定全部目标文件，在写入任何字节前统一复核全部前像 `beforeSha256`；任一文件出现外部篡改冲突时整批零写入拒绝，发布中途遇系统异常自动利用前像快照逆序回滚已写文件，成功后逐文件记入 `file_changes` 账本。
- `ContextService` 的 `previewRewind` 与 `executeRewind` 聚合指定消息之后当前会话在 `file_changes` 中的净文件变更，撤回前逐文件比对当前磁盘哈希与预期 `afterSha256`，存在外部手改时锁定文件撤回防止强覆，安全撤回后自动在目标节点派生新分叉会话。

## 016 · 对话工作台深水区

对话侧栏新增脱敏 SQLite FTS5 全文检索、会话置顶、重命名及渐进式回收站弹窗；输入舱底栏按需开启上下文压缩检查点弹窗，会话顶栏在存在同源谱系分支时按需展开双栏分叉对照视图。

- `SessionWorkbench` 与 `SessionFts` 在启动事务中自动补齐旧库列定义并回填已提交标题及消息，所有检索词与返回摘录均先经 `redactSecrets` 脱敏，`interrupted_partial` 半截消息与软删会话严格排除在检索之外。
- 回收站实行两段式软删与 Purge：忙态或存在待审批项的会话禁止软删及彻底删除；Purge 时先将子分支 `parent_session_id` 上移继承并将关联 `usage_logs.run_id` 置空，确保累计计费、日预算与文件变更审计账本零丢失。
- 上下文压缩记录覆盖边界与摘要 SHA-256。`porta-native` 后续调用仅向模型发送压缩摘要与边界后新消息；`codex-app-server` 压缩后解除旧线程绑定，下一轮自动开启新线程并注入脱敏压缩上下文前缀。画布保留全部原始消息与任意节点分叉能力。

## 015 · 外部客户端挂载 Porta

015 根测试 247/247，正式窗口覆盖五种客户端的启动配置，日志中 171 个不同 PID 核对后，测试进程存活 0。完整证据见同仓验证记录。

扩展与记忆的能力页有「挂载 Porta」入口。五种配置片段均从固定程序、独立参数和可选授权根生成，桌面用宿主重建并复制。外部工具通过所有者专用握手定位 Core。无根暴露三项管理工具，有根共十项。Profile 预览仅同一连接可确认，磁盘前像或命名快照变更应重新预览。工作区、客户记忆与会话归属由 Core 每次验证。读取会话摘要只返回同仓已存压缩摘要、结构化活动计数和最近独立复核结论。

工作区命名、命令片段与配置文件位置见 [客户端指引](mcp-clients.md)。014 主线业务为 `1ae0562`，分卷索引 `7b457dd`，四类漂移归零。

## 014 · 六客户端、配置迁移与预算

中转路由保留四张常用 CLI 卡，展开可见 Continue 和 Aider。渠道、路由组及命名快照可在设置中导出和预览导入。快照冲突、目标端状态变化或客户端磁盘文件发生前像漂移时，重新预览再确认。需鉴权的渠道在目标设备另填密钥。Aider 解析使用离线冻结的 `yaml@2.9.1`，原件恢复沿用既有 SQLite 密封快照。

「费率与日预算」按 UTC 日归集。基础报价来自 `cc-switch@03e93b7`，场内覆盖按渠道和实际上游模型匹配。结算时冻结该次费率；从未报告、仅有部分计数及欠缺价格的调用分别计数。已结算 80% 给出提示，达到 100% 后限制下一次出站；普通请求可走允许的备选，严格点名单渠道保持原授权。显式一次性放行绑定范围、UTC 日与操作 ID。全局、组和渠道上限同时触发时须各自放行。直接推理口在本地拒绝时返回 HTTP 429。预算金额是本机按报告 token 估算，单笔实际费用可能越过日限。

从旧库启动会补齐当天已落日志的计费条目。新库在取得所有者锁、核对版本后开启 WAL，并在一次事务内完成建表和恢复。工作树使用独立依赖链接，根测试以隔离用户运行；包管理器发现依赖失配时返回错误。Core 与本地能力测试各最多同时运行 6 个测试文件，避免在 24 逻辑核主机上同时启动过多 Windows 权限检查进程。Web 包同时运行两个测试文件，包含真实本机中转的审批和队列用例沿用产品时间预算，并在失败时报告回合终态。官方引擎的定向插话在 start 已发出时先等该回合的回执，重启和未获确定回执仍保留挂起。本次根测试 234/234，正式窗口覆盖六客户端、迁移、预算与重启。详细反例、计数及路径见同阶段验证记录。013 的索引收口为 `32e2c3d`，四类漂移均为 0。

## 013 · 本机引擎与私有渠道

未设置宿主配置时，聊天输入舱的「引擎设置」可发现 Codex、选择程序、保存默认模型。显式宿主设置优先，其次是 SQLite 手选值，再取安全目录发现结果。重扫保留手选值。默认模型为 `gpt-5.4`。非标准 npm 安装目录仅接受本版验证过的 0.153.4 启动脚本及 Windows x64 原生载荷。升级官方包时需重新验握手和摘要。HTTP 只保存模型；手选路径由原生对话框经父子进程私有 IPC 授权。活动回合沿用启动时的程序、模型及费用来源。

中转区「自定义私有渠道」与行内菜单支持协议、端点、别名、启停和删除。删除引用中的渠道需要确认具体组名；确认时若组已变更会重新给出清单。换端点或协议时先持久化停用旧行，再清除旧 DPAPI 条目。凭据库写入繁忙时保留待办，重启后每五秒重试一次；收到清除回执前阻止复用该 ID。模型发现与推理均在异步取密钥后复核渠道身份。

行内自检只在点击时调用所选渠道，最多四次、每次上限 48 输出 token。工具往返用固定本地应答；点击已有诊断徽标只查看最近结果。源代码变更未触及安装包。复验请使用 F 盘隔离测试身份与回环上游。

## #06 品牌版 · 012 补交与旗舰版 Stage 0

1.0 的安装包、便携程序和系统托盘改用 #06 彭罗斯六角回环。主图标为 P01 钛银黑曜，随包备选为 P07 白瓷水墨与 P12 极简纯白负片。源 SVG 和重建脚本随库保存。桌面初始主题为日间 `#f5f2e9`，夜间为 `#000000`。在调色台可改徽标配色。

首发、选择或授权工作区、纯对话入口共用当前会话缓存。空会话首次发送期间同步拦截重复 Enter 或鼠标提交；创建失败后保留输入。图像与视频工作台的高级参数可带值收起。安装验收将用户目录、临时目录、CLI 和 Electron 配置全部指向 F 盘，只读取产品专属卸载注册项的元数据。

品牌版安装器、`portable\Porta.exe` 和 `SHA256SUMS.txt` 位于 `F:\dev\build\hlhaya_porta\release\brand-06\hlhaya-porta-1.0.0-win-x64`。根门禁 203/203；安装与便携版的冷启动、托盘与退出数据见 `docs/verification.md` 本阶段条目。

## 012 · Windows 1.0.0

发行目录含安装器、portable 与 SHA256SUMS.txt。桌面、Core、CLI、Web 版本均取 1.0.0。便携目录和安装版使用随附的 Node/Electron 与 MinGit。首次启动会把已有 SQLite 格式 0 升为 1；更高的未知格式在业务建表之前拒绝打开。诊断导出以固定字段重新构建健康统计、路由组冷却原因计数、数据库版本和当前项目的 AOCI 摘要。窗口只取得文件名和保存状态。重新打包和验收的命令见 012 规格；当前用户安装的数据目录与应用目录独立。

本地发行文件在 `F:\dev\build\hlhaya_porta\release\hlhaya-porta-1.0.0-win-x64`。保留各阶段独立工作树、对应 F 盘构建和冻结依赖，供按提交复验；退役工作树时一并清理，勿跟随目录联接删除共享目标。临时草稿递归清理被自动审批拒绝，已归集到 `F:\Codex\待清理\2026-12-03` 对应项目批次。含联接的组件预验目录仅登记原路径。

## 011 · 终端命令与巡检

`porta status` 通过当前 SID 专属 `runtime.json` 找到已运行的 Core。`porta ask --session` 是显式推理操作；`porta cli-switch` 可先返回预览，再用 `--apply` 应用同一收据，`porta profile use` 使用已保存的快照。在「扩展与记忆」创建 Git、AOCI、渠道或配额巡检，最小间隔 15 分钟，连续三次失败自动挂起。需要人工决定的结果冻结在提案里，确认和忽略只更新提案状态。托盘将未处理项计入待审批。

## 010 · 可选官方引擎

会话先绑定工作树，再从聊天区选择官方引擎并确认费用来源。当前适配 `0.153.4`，宿主须登记绝对可执行路径和模型，其他版本显示不可用。转发到原生引擎的工具步会排除已绑定官方计费指纹的队列条目。明确收到“无活动回合”回执时只新建一轮；回执不明、失败、停止或重启会保留 held。审批只允许当前步骤；进入 Safe Mode 会中止活动引擎。官方真实二进制的回环复验入口为 `scripts/verify-codex-loopback.mjs`，仅使用自建的隔离配置。

## 009 · 渠道、组路由与 CLI 接管

中转路由包含预设与凭据、组与遥测、本机 CLI 三个子页。已接入 36 项预设，Magpie 3425 探测和配额只读。外部客户端使用持久化的独立回环推理令牌；管理口拒绝该令牌。用户在桌面确认逐文件预览后才写入配置，恢复操作使用加密前像与哈希复核。配置文件短期被占用时有界重试，持续占用会保留原配置并返回明确错误。根 test 默认创建隔离用户目录。009 的专属工作树及 F 盘日志保留供复验。

## Phase 3 开场 · 桌面品牌与工作台合流

界面打磨分支 505ed05 已合入。桌面采用候选 14，顶栏默认及托盘采用 04。托盘向鉴权 Core 读取四态，退出后解除轮询。重建图标使用 scripts/build-brand.py；常规打包直接使用已提交的七层 ICO 和四张 PNG。外部会话导出的嵌套凭据字段及 HTTP 鉴权头经同一脱敏规则处理。下一阶段 009 使用独立工作树。

## 008 扩展、记忆与中转

从「扩展与记忆」选择已绑定工作区的会话，可启停宿主登记的 MCP 服务和项目 Skills，查看索引巡检、维护各层记忆并搜索本仓会话摘要。在宿主配置的 `workspacePolicies` 登记客户目录并设 `clientProjectIsolated: true`。Core 根据真实目录实施隔离，子目录继承。记忆导入导出是显式文件操作，读取同步文件失败时仍可检索和创建普通记忆。手动创建带稳定操作 ID，可在响应丢失后重试。切换 Safe Mode 会使先前待审批的扩展授权失效。

「中转路由」使用真实网关策略与逐次台账。可按角色、渠道、模型和时间筛选，用量缺失的尝试单独计数。缓存比例只采用具有完整计数口径的样本。读取余额需要宿主为渠道登记同源只读 `balanceEndpoint`，返回金额与币种。AOCI 工具位置由宿主 `aociExecutable` 指定，本机 Windows 默认路径为 `E:\dev\tools\aoci-code\0.2.0-rc2\aoci.exe`。桌面仅能提交会话标识和已审定的操作。

007 和 008 的回环夹具、重启与故障反例均随对应包的正式 test 入口运行。006–008 正式工作树及各自的 F 盘依赖和隔离构建保留供按阶段复验。独立审阅结束并退役相应树时可按树清理，勿跟随 pnpm 联接删除共享存储。隔离产物位于 `F:\dev\build\hlhaya_porta`，验证日志在 `F:\dev\cache\hlhaya_porta`。

## 007 媒体工作台

在图像或视频工作台先选已授权会话，再指定渠道、文稿和素材。确认页列出实际要发出的文稿选区及参考资产哈希。单据详情保留受理编号、来源原文、配方和父边。模型上报的 seed 与配方请求值分别保存。素材切换工作区后需要重选或显式放弃失效首帧。

宿主配置 `mediaChannels` 可登记图像中转、异步视频和本地 ComfyUI 模板。个人凭据由宿主按引用解析。默认 CAS 位于数据库旁的 media 目录，也可由宿主设置 `HLHAYA_PORTA_MEDIA_DIR`。已受理视频重启后按原单轮询；提交回执丢失时可查单或注明理由核销。改变渠道目的地址会冻结旧单并保留编号。文件导入上限 4 MiB，单个渠道产物上限 24 MiB。

## 006 双工作树协作

在「对话与谱系 → 协作任务」选择双树，绑定两个已获准的工作区、登记写目录、模型与共享契约。重叠时先分配唯一负责人。根卡展示每位的确认版本、交付版本和契约实测 SHA，可从跨会话检索打开某一次返工的真实提交。撤权后仍可核销在途冻结额度。普通返工只发送当前授权指令，发送上一版文件和复核意见须在卡上另行确认具体交付。

007 由本阶段已对齐索引的主线开独立树。阶段证据及回环窗口记录见本仓验证记录。

## 005 合流与 006 接续

工程 `c7b8e80` 与界面 `2a8390e` 合流为 `4960ab8`。主题和协作任务共用正式窗口，夜间切换与快捷键已复验。单树入口和两种媒体模拟协议继续可用。006 从本批主仓索引提交开独立树，扩展双方工作区身份、唯一写负责人和新版验收锁。

## Phase 1 主仓与 005 工程工作树

主仓已从 `99d92e3` 快进到 `02e380f`。004 工作树已先行将总设计 §5 及三项修订单独提交为 `7c00f61`，主仓核对差异后接收同一笔提交。独立索引提交 `20a8266` 仅含基线与代码卷。项目绑定工具确认 190/190 项。005 工作树 `F:\hlhaya_porta-worktrees\feat-native-collaboration-batch1` 从该提交创建，立项提交为 `a18d73c`。

**从正式入口使用。** 配置文件通过 `HLHAYA_PORTA_CONFIG` 指定。代码任务需要声明文本渠道可识别的模型、登记固定检查和工作区本地 Git 作者。用根工作区构建后运行 `pnpm --filter @hlhaya-porta/desktop start`，绑定有初始提交的工作区，在「对话与谱系 → 协作任务」选择可写目录、检查与模型。批准后每轮先提交该轮授权的文件，再运行登记检查。返工前卡片列出将发给执行位的原文件版本与目标，审查位另行授权可见 Diff 或检查摘要。

**本机媒体。** 从仓根运行 `pnpm --filter @hlhaya-porta/media-channels start:mock`，把输出的 `mediaChannels` 放入启动配置，再启动宿主。A 生成 PNG，B 用授权的首帧生成 5 秒无声 AVI。重启 Core 或桌面时保持模拟服务运行，方可查回该服务内存里的原单；模拟服务重启后找不到旧单时继续冻结额度，用户可填写依据按上界核销。

**恢复与复核。** 用户发送权限、工作区授权、单步及根额度分别核验。已确认在本地被拦的预留立即释放。旧授权在途作业只可查原单。代码步骤独立登记预期 HEAD、原始字节前后像及实际交付 SHA；局部写入与提交现场不明时，先在任务审计对照 `file_write_prepared`、`file_committed` 与磁盘，再修订策略接收新基准。同一授权不会自动重派。彻底退出回收本任务的进程，关闭窗口到托盘继续托管。

Git 指纹采用有界读取。当前最多 4096 个索引及未跟踪条目，每个文件 4 MiB，暂存内容及磁盘内容各计 32 MiB。已跟踪的根 `.env.example`、`.aoci/.gitignore`、`.aoci/config.json`、`.aoci/baseline.json` 只参与本地指纹。超限或遇到其他受保护条目会停止验收。Git 引用已更新到索引发布之间的极窄断电窗口保留 `index.lock`，需要核对实际引用和预备索引。该窗口的硬断电尚未实测。

文件写入在落好意图后、遇到 Windows 共享拒绝重试前都会重新核对原始字节。Porta 写入者按规范路径互斥。外部程序可以绕过该锁；Windows 的普通替换接口不能把最后一次哈希比对和替换合成一个条件操作。外部编辑器恰在这两个动作之间完成的写入仍有被覆盖的可能。

F 盘隔离产物与工作树依赖保留给这笔 005 的交叉复核及正式启动。复核结束、无需重跑时可按工作树清理。独立界面小单继续拥有 theme 和 primitives.css。005 的验收数据及根命令见验证记录。

## 历史工作树 · 004 共享文件工作区

003 已快进进入主仓。业务提交为 `b90f70c`，独立索引提交为 `99d92e3`。AOCI 核对 152 个受管对象，`verify`、`check` 通过，最终 Guide 为 `aligned`。项目版本仍为 `0.1.0`，本批归入 Unreleased。

004 工作树为 `F:\hlhaya_porta-worktrees\feat-phase1-shared-workspace-files`。任务单 `273cf5c` 先于界面合流 `4d1754d`，合入指定界面版本 `1572bd3`。索引定稿时纠正了基础 SQLite 表与工作流表的归属，`5b46278` 已接入最终主仓索引。主仓与工程树使用同一份 003 正式索引基线。

聊天正文、编译器报错、Git 提交文件共用工作台右侧的文件页签。通过原生选择器授权目录，再从对应会话打开文件。浏览器和桌面使用同一组工作区类型。文件 ID 的定位范围含工作树根的真实身份，旧会话和分叉会话保留原绑定。首次访问 003 遗留会话时，Core 从宿主当前授权的根补记身份。用户选择同路径的新目录须新建会话。

- `GET /api/workspaces` 返回当前授权根。其余固定操作位于 `POST /api/workspaces/:id/<操作>`，IPC 提供同名方法。目录页最多 200 项，过期游标重取首页。读取上限为 128 KiB，SHA 按原始字节计算。编辑器用 LF 正文；`sourceText` 保留 UTF-8 BOM 和每个原始换行。
- 保存、撤回和恢复以 `operationId` 和预期哈希识别请求。模型提案另外关联会话、Run、消息和审批。SQLite 先登记写入意图，原始前像按哈希保存。进程重启后以实际磁盘后像确认收据，若状态不明则保留现场。只有批准的固定检查程序可执行。
- 用户选区由 Core 按会话根、完整 SHA 和闭区间行号重新读取。已受理回合重发返回原收据。当前选区只随普通回合提交，忙时由用户等候再发送。
- Git 面板区分暂存、未暂存、未跟踪与历史提交。用户先预览再恢复单文件。自定义 clean 过滤器及工作树编码转换显示为受限；单文件恢复使用 Git 原始文本 blob。验收证据见[验证记录](verification.md)。

依赖和工作树隔离产物保留在 F 盘，以便复核此批。通过 004 合流复核后可清理该工作树安装物和同名构建目录。主仓索引收口对应 003；004 的增量索引随其实际合入主仓处理。

## 历史工作树 · 003 桌面集成

主仓 `main@d8eb42d`。集成工作树 `F:\hlhaya_porta-worktrees\feat-phase1-integration` 从 `b8faeb9` 开出，任务单提交 `d305435`，随后合入界面侧 `1543841`。合流点为 `2d76672`，根依赖与构建合流见 `eab4ed8`。冻结补充见 [003](specs/003-phase1-desktop-web-integration.md)。工程主编 Core、能力总线、桌面宿主与 E2E。界面侧在已有 Web 接线基础上主编 Git 详情加载、失败与演示数据隔离。Web 实际入口统一消费以下传输类型。

- `window.porta.pickWorkspace()` 无参数，返回 `{path:string} | null`。成功后重读 `status().trustedRoots` 并选中新根。取消保留原选项。
- `GitChangedFile.patch` 含 `kind`。text 的 `hunks[]` 带 `header,oldStart,newStart,lines`，lines 保留 Git 前缀；其余为 empty、binary、too_large、restricted。remote 缺失 patch 时提示数据不可用。
- `subscribeRunEvents(runId,onEvent,{onOpen(sequence),onClose(error?)})` 返回独立退订函数。错误后客户端重建订阅并核对权威快照。

## 001 与 002 的来源

Phase 1 的 001 和 002 已在本地分支 `feat/phase1-relay-core` 实现。基点为 `main@d8eb42d`，工作树为 `F:\hlhaya_porta-worktrees\feat-phase1-relay-core`。仓库版本为 `0.1.0`，本轮提交归入 Unreleased。产品体验工作树负责 `apps/web/**`。批次范围与验收证据见 [001](specs/001-phase1-relay-and-core-daemon.md)、[002](specs/002-phase1-tools-queue-desktop.md) 和 [验证记录](verification.md)。

| 批次 | 已实现的入口 |
| --- | --- |
| 001 A · `44d65f1` | 四协议 SSE 网关、聚合与故障切换、熔断、首次有效输出边界、按尝试记账 |
| 001 B · `a20ff58` | 回环 Daemon、启动令牌、SQLite 文件库、会话与 Fork、幂等占位、Run 快照与 SSE、显式停止和重启恢复 |
| 002 A · `7a2cb37` | 受控文件读取、可寻址前像与差异提案、固定命令审批、Git 历史和详情、技能及工具延迟加载 |
| 002 B · `12cb529` | 持久插话队列、挂起与恢复、多步工具循环、按工具调用 ID 回传、文件与命令审批 API |
| 002 C · desktop | Windows Electron 窗口、托盘、Core 子进程生命周期、限定引用的 DPAPI 凭据桥 |

## 启动与数据

在集成工作树安装和构建后可以分别启动独立 Core 或桌面宿主。两种入口均支持用 `HLHAYA_PORTA_CONFIG` 指定 UTF-8 JSON 配置文件。配置有 `channels`、`policy`，可选 `defaultModel`、`allowedOrigins`、`trustedRoots`、`checkProfiles`。

```powershell
pnpm install --frozen-lockfile --ignore-scripts --store-dir F:\dev\cache\hlhaya_porta\store
pnpm run build
```

- 独立 Core 使用 `D:\node.js\node.exe F:\dev\build\hlhaya_porta\feat-phase1-integration\packages\core\dist\cli.js`。默认监听 `127.0.0.1` 随机端口，可用 `HLHAYA_PORTA_DB`、`HLHAYA_PORTA_PORT`、`HLHAYA_PORTA_HANDSHAKE` 指定数据库、端口和握手文件。独立模式的 `credentialRef` 须引用 `HLHAYA_PORTA_CREDENTIAL_*` 环境变量。默认握手文件只授权当前 Windows SID。
- 桌面宿主使用 `pnpm --filter @hlhaya-porta/desktop start`。配置启用的渠道决定哪些凭据可录入。主进程以 Windows safeStorage 加密后写入用户目录 `%APPDATA%\hlhaya_porta\credentials.sqlite`，限定子进程通过私有 IPC 按引用解析。窗口关闭后驻留托盘，选“退出”关闭 Core。工作台从本次构建的 `packages/web/dist/index.html` 加载。中转路由录入凭据，对话页通过 Windows 原生选择器授权工作区，Git 存档树按绑定会话读取提交。
- F 盘集成产物在 `F:\dev\build\hlhaya_porta\feat-phase1-integration\packages`，其中 `web/dist` 由 Vite 生成。Vite 缓存位于项目缓存的 `feat-phase1-integration/vite-web`。桌面 E2E 测试库和未登记的 Git 仓在 F 盘临时创建并随用例释放。工作树安装依赖和编译产物保留到本分支复验、合入后，供复跑和联调。

002 的临时依赖递归清理被自动审批以 `blocked by policy` 拒绝。一次性排版工具的 62 个普通文件已移入 `F:\Codex\待清理\2026-12-03\hlhaya_porta-002\format-001`。工作树根、relay-gateway、core、capability-bus、desktop 的五处 `node_modules` 含联接，保留在 F 盘供本分支继续构建与联调。该分支联调结束后可按同批 `manifest.json` 中的实际路径清理工作树安装物，联接目标须单独处理。

## 已联调的前后端入口

- **发送与停止。** 空闲会话调用 `POST /api/sessions/:id/turns`。忙时显式排队，`POST /api/sessions/:id/queue` 接受 `{clientTurnId,text,sendNow?}`。同一发送动作重试沿用原 ID。`GET /api/sessions/:id/queue` 可重读队列。用户停止、Run 失败或进程恢复后，未消费消息全部置为 `held`。挂起项保留，用户可立即另发普通消息。对条目显式 POST `resume`、`remove` 或 `send-now`。Send Now 在下一次模型调用前消费，本 Run 没有后续模型步时转入下一轮。
- **流与审批。** 用带鉴权头的 fetch 订阅 `GET /api/runs/:id/events`。以订阅响应头 `X-Porta-Sequence` 对照 Run 快照，重读会话并按 `lastEventSequence` 去重。按 `model_step_started` 的 `messageId` 区分同一 Run 中的助手消息。关闭订阅释放连接，停止生成走 `POST /api/runs/:id/cancel`。会话详情可恢复待审批列表。展示提案后调用 `POST /api/approvals/:id/decision`，传 `{approve:boolean}`，用 `GET /api/approvals/:id` 查询最终状态。
- **Git 存档。** `GET /api/sessions/:id/git/history?limit=50&cursor=...` 支持分页，`STALE_CURSOR` 时从首页重新拉取。`GET /api/sessions/:id/git/commits/:sha` 返回指定提交详情。预配置根和本次通过原生选择器授权的根可用。动态授权随宿主退出失效。前端提交的 `workspacePath` 只负责选取。读适配器返回脏工作区状态，供界面展示。
- **桌面集成。** 19 个业务方法只对正式页面主 frame 开放。渲染层拿到订阅起始序号、帧与异常关闭通知。刷新或退订释放相应流。每个订阅的待确认数据限定为 64 帧、128 KiB，超限触发快照重订。宿主启动令牌和凭据解析均归主进程。

003 最终门禁覆盖六包构建、类型检查、14 文件 41 用例和 L2，所有用例通过。完整命令、临时仓数据、独立复核修订与本次 PID 见 [验证记录](verification.md)。

## 003 验收当时的合流与索引建议

建议复核集成 HEAD 和根门禁后，若主仓仍是此次验证的祖先，在干净主仓通过 `git merge --ff-only feat/phase1-integration` 接收已经验证的历史。若主仓已分叉，先回集成树合入新基点并复测。保留两条源工作树至负责人确认。收尾时工程源仍在 `b8faeb9`，界面源已独立推进到 `1572bd3`（共享工作区面板和三个工作台）。本单合流与 E2E 的界面基点为 `1543841`。后续接入 `1572bd3` 时单独合流并重测。集成树的 `docs/specs/004-phase1-shared-workspace-files.md` 为另一会话留下的未跟踪草案，保留原位。

合入后，用 `E:\dev\tools\aoci-code\0.2.0-rc2\aoci.exe --repo "D:\AAA PROJECT\hlhaya_porta" status` 核对项目身份与索引布局。本轮开场是 `authoring_required`，0 条语义条目。收到授权后按项目绑定的正式 Guide 建立缺失条目、核对变更与真实源码，再运行 verify，并将索引更新独立提交。合入主仓、索引写入和推送均留待负责人决定。

Git 隔离编译副本、独立选择器探针、一次性排版工具的递归清理被自动审批以 `blocked by policy` 拒绝。三批普通文件分别为 903、73、62 个，已归集到 `F:\Codex\待清理\2026-12-03` 下的 `hlhaya_porta-003-git-patch`、`hlhaya_porta-003-picker`、`hlhaya_porta-003-format` 并登记清单。正式测试库由用例回收。

## 维护时要保留的边界

网关独占重试，已产生有效输出的请求中断后保留半截回复供显示。模型上下文只取已提交消息。按渠道绑定私有协议元数据。未知用量保留未知，在途尝试重启后记为失败且计费未知。

一次 Run 上限 8 次模型调用，每步上限 32 个工具调用。默认只暴露基础工具目录，显式搜索后才加载 deferred Schema。文件审批执行前重新验路径和内容哈希，前像按 SHA-256 保存。固定检查命令以当前 Windows 用户执行，宿主配置是该能力的信任边界。共享契约包含队列项、审批状态、会话详情、模型步事件与只读 Git 数据。

AOCI 使用项目绑定的本地 CLI 查看状态。003 主仓索引已完成对齐。历史研究、协议来源与版本路线分别见 [复用台账](reuse-registry.md)、[ADR](adr/) 与 [总设计](design.md)。
