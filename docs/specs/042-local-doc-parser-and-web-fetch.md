# 042 · 本地富文档解析（PDF/DOCX/XLSX/PPTX/HTML/CSV/TSV）与受控 web_fetch 网页提取

- **阶段编号**：042
- **状态**：已合入主线
- **目标范围**：打通零新增外部运行时 npm 依赖的纯 TypeScript 富文档解析器与受控 SSRF 防护 `web_fetch` 抓取管线，覆盖知识库（`KnowledgeVault` 本地索引 + URL 网页入库）、聊天对话附件挂载（最大 `8 MiB` Base64 / `4 MiB` 文本）与 `CapabilityBus` 按需工具（`parse_document` / `web_fetch`）。

## 1. 架构与安全设计

- **契约与纯线性 HTML 提取（`packages/contracts`）**：
  - 新增 `packages/contracts/src/html-markdown.ts`，基于线性 `indexOf` 分片提取正文结构（标题、段落、列表、代码块、引用、表格、链接）与实体解码，避免嵌套回溯正则导致的 ReDoS（`MAX_HTML_INPUT_CHARS = 2_500_000`，内联递归上限 `depth >= 10`）；同时提供 `csvToMarkdownTable` RFC 4180 转置输出 Markdown 表格。
  - `packages/contracts/src/multimodal.ts`、`knowledge.ts`、`desktop.ts`、`error-catalog.ts` 扩展 `PrepareChatDocInput.bytesBase64`、`ImportKnowledgeUrlInput` / `KnowledgeUrlImportResult`、`PortaDesktopBridge.knowledgeImportUrl` 与 9 项错误码（`WEB_FETCH_PRIVATE_BLOCKED` / `WEB_FETCH_UNSUPPORTED_TYPE` / `WEB_FETCH_TOO_LARGE` / `WEB_FETCH_REDIRECT_LIMIT` / `WEB_FETCH_UNAVAILABLE` / `DOCUMENT_PARSE_FAILED` / `DOCUMENT_TOO_LARGE` / `DOCUMENT_UNSUPPORTED_FORMAT` / `ZIP_BOMB_REJECTED`）。
- **受控外网抓取（`packages/relay-gateway`）**：
  - `preset-network.ts` 导出 `isPublicIpAddress`、`isPrivateHostname` 并向 `web-fetch.ts` 暴露可复用公共传输原语（`allowPublicHttp`、`allowRedirectResponse`、`decompressManaged`），继续绑定受管代理与真实连接目标的公网 IP 校验（拦截回环/私网/单标签域名/带账密 URL）。
  - `web-fetch.ts` 实现 `fetchWebPage` / `validateWebFetchUrl` / `WebFetchFault`：最多 `3` 跳手动跟随重定向（严禁 `https -> http` 降级）、基于响应头与 `<meta charset>` 的 `gb18030`/`utf-8` 解码、`2 MiB` HTML/文本响应截断、`6 MiB` 远端 PDF 字节收集与凭据脱敏。
- **纯 TS 富文档解析器与 `CapabilityBus` 按需工具（`packages/capability-bus`）**：
  - `document-parser.ts` 仅依赖 Node 24 内置 `node:zlib` 实现离线解析：
    - ZIP 炸弹硬防护：路径穿越拦截（`..`）、最多 `512` 条目、单条目解压缩 `<= 8 MiB`、累计 `<= 16 MiB`、压缩比 `<= 100x`（解压前后双检）；
    - DOCX / XLSX（含自闭合 `<c .../>` 单元格与共享字符串表）/ PPTX 幻灯片顺序文本抽取；
    - PDF 1.7 `FlateDecode` 流解压 + `ToUnicode` CMap（含多码点/代理对 `bfrange`）与线性 `BT/ET` 文本操作符提取（无文本层自动识别扫描件并给出告警）；
    - 工作区受限字节上限对齐 `workspace-object.ts` 的 `MAX_WORKSPACE_DOC_BYTES = 4 MiB`，富附件上限为 `MAX_RICH_DOC_BYTES = 8 MiB`。
  - `packages/capability-bus/src/index.ts` 注册 `parse_document`（允许 Safe Mode 只读调用）与 `web_fetch`（Safe Mode 拦截并包裹 `[EXTERNAL_WEB_CONTENT ...]` 防注入标签），并将两者放入 `deferred` 集合（维持默认 eager 工具数 `<= 16`），在 `search_capabilities` 中按 Safe Mode 与 `webFetcher` 挂载状态动态过滤 `web_fetch`。
- **Core、Desktop 与 Web 端接入（`packages/core`、`apps/desktop`、`apps/web`）**：
  - `knowledge-chunker.ts` 接入 `.pdf/.docx/.xlsx/.pptx/.html/.htm/.csv/.tsv` 增量索引；`knowledge-vault.ts` 新增 `importUrl`（Safe Mode 403 阻断、扫描 PDF 返回 `400 DOCUMENT_PARSE_FAILED`、`sync()` 保留 `web/` 摘录快照目录）与 `POST /api/knowledge/import-url`。
  - `attachment-service.ts` 扩充富文档后缀与 `<= 8 MiB` Base64 解析通道（JSON 限额提升至 `12 MiB`）与严格 UTF-8 `try/catch` 解码；`arena-service.ts` 在工具展示与执行双闸门排除 `web_fetch`。
  - `apps/desktop` 注册 `knowledgeImportUrl` 窄桥、将 `/api/knowledge/import-url` 与 `/sync` 超时调高至 `60s` 并同步更新 `preload.cjs` 与 `electron-runner.mjs` 至 `175` 项 `window.porta` 键白名单。
  - `apps/web` 在 `KnowledgeVaultCenter.tsx` 增加 URL 网页入库栏与 `web/` 快照角标（`/web\/[^/]+\/.+-[a-f0-9]{8}\.md$/i`），在 `useChatAttachments.ts` / `ChatComposer.tsx` 放开对应富文档选择、客户端字节上限校核与错误中文归因。

## 2. 封板验证证据

- **测试套件与静态门禁（证据 `F:\dev\cache\hlhaya_porta\v3-042-sealed-test.log`）**：
  - `pnpm typecheck` 退出 `0`；Vite 转化 `301` 模块，产物无任何 `> 500 kB` 单块（最大 chunk `CodeMirrorEditor` `346.93 kB` / gzip `112.72 kB`，主 `index` `345.42 kB` / gzip `117.54 kB`）。
  - `impeccable detect apps/web/src --json` 返回 `[]`；`repo-release-check.ps1 -Level L2 -MaxFileLines 800` 返回 `PASS (PASS=9, WARN=0, FAIL=0)`。
  - 全八包 `pnpm test` 全部通过（总计 **327/327**，`0` 失败、`0` 取消、`0` 跳过）：`contracts` `3/3`、`relay-gateway` `40/40`、`media-channels` `16/16`、`capability-bus` `57/57`、`core` `123/123`、`desktop` `43/43`、`web` `37/37`、`cli` `8/8`。
  - `tasklist /FI "IMAGENAME eq electron.exe"` 确认 `0` 残留进程；独立只读代码审查（含 `deferred` 懒加载二次复核）输出 `BLOCKING FINDINGS: NONE`。
