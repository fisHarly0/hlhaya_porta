# 034 · CodeMirror 6 代码编辑器与验证台交互式流式终端

- **状态**：实施中
- **所属分支**：`feat/034-codemirror6-and-interactive-terminal`
- **用户决策确认**：`1a2a`（1A：CodeMirror 6 MIT 懒加载编辑器；2A：零原生插件受控 SSE + stdin 交互式流式终端）

## 1. 规格范围与接口契约

### 1.1 `WorkspaceDock` CodeMirror 6 受控代码编辑器

1. **按需代码分割**：
   - 主区仅保留 `React.lazy` 包装的 [CodeMirrorEditor.tsx](../../apps/web/src/workspace-dock/components/CodeMirrorEditor.tsx)，首屏聊天工作台零额外加载。
   - [codemirror-languages.ts](../../apps/web/src/workspace-dock/components/codemirror-languages.ts) 对 `@codemirror/lang-{javascript,json,css,html,markdown,python,rust,sql}` 使用动态 `import()` 按扩展名懒加载并缓存，杜绝单块超 `500 kB`。
2. **编辑器能力与主题一致性**：
   - 使用 `@codemirror/{state,view,commands,language,search}` 与 `@lezer/highlight` 实现行号、活动行高亮、代码折叠、括号匹配、多光标选区、缩进、`Ctrl+F / Ctrl+H` 内置查找替换及 `Ctrl+S / Cmd+S` 保存。
   - 配色与字体完全通过 `--cm-*` 与 `--term-*` CSS 变量绑定，兼容「温润书页（日）」「现代云白（夜）」「手动终端黑夜」与高对比方案。
   - DOM 契约保持与既有驱动与无障碍语义一致：编辑内容区具备 `aria-label="编辑 <relativePath>"`，外层标注 `data-cm-editor={relativePath}` 与 `data-editor-mode="codemirror6"`。
3. **只读行选区与前像锁保持不变**：
   - 非编辑草稿态维持 `.wd-code-lines button[data-line="N"]` + Shift 范围选区「引用到对话」完整能力；
   - 混合换行只读文件、二进制文件与超 `1 MiB` 文件禁止进入编辑。

### 1.2 验证台受控交互式流式终端（零 `node-pty` 原生编译）

1. **协议扩展（`@hlhaya-porta/contracts`）**：
   - `CheckRunSnapshot` 新增可选字段：`ansiOutput?`、`interactive?`、`stdinOpen?`、`adHocCommand?`、`relativeCwd?`、`riskHints?`。
   - 新增 `StartTerminalCommandInput`、`WriteCheckStdinInput` 与 `CheckTerminalEvent`（`snapshot` / `chunk` / `done`）。
   - `DesktopBridge` 扩展 `startWorkspaceTerminal`、`writeWorkspaceCheckStdin`、`subscribeCheckRunEvents`。
2. **双路输出管线与安全清洗（`capability-bus`）**：
   - 从 [process.ts](../../packages/capability-bus/src/process.ts) 单一真源导出 `resolveAdHocShell(command)` 供 `CapabilityBus` 与 `CheckService` 共用。
   - 新增 `sanitizeAnsiSgrOnly(raw)`：统一 `\r\n -> \n`，剥离 OSC 序列、光标移动等非 SGR CSI 序列、`ESC` 单字符转义与危险 C0 控制符（仅保留 `\n`、`\t` 与颜色/修饰类 SGR `\x1b\[[0-9;]{0,32}m`），并经 `redactSecrets` 脱敏。
   - `startControlledCheckProcess` 新增 `interactive`、`preserveAnsiColors` 与 `onStreamChunk`，产出纯文本 `output` 与安全 SGR `ansiOutput`；超 `256 KiB` 采用头部 `64 KiB` + 尾部 `192 KiB` 滚动窗口裁剪（长输出不冻结尾部流）。
   - `writeStdin` 仅在 `interactive && child.stdin.writable` 时可用，单次上限 `16 KiB`；输入 `\x03` 触发受控取消终止整棵子进程树；其余 C0 控制字符自动剔除（保留 `\n/\r/\t`）并同步回显脱敏后的 `stdin` 流帧；`closeStdin()` 安全关闭 EOF。
3. **Core 路由、Safe Mode、风险二次确认与 SSE（`packages/core`）**：
   - `POST /api/workspaces/:wsId/checks/terminal`：校验工作区、Safe Mode 硬拒（`409 SAFE_MODE`）、规范化相对 `cwd` 并经 `ws.locate(..., { directory: true })` 防 `../` 与 Junction 逃逸、命中 `detectCommandRiskHints` 且未确认 `confirmedHighRisk: true` 时返回 `409 HIGH_RISK_CONFIRMATION_REQUIRED`、并发运行数上限 2。
   - `POST /api/workspaces/:wsId/checks/runs/:runId/stdin`：按受管运行态安全注入标准输入或触发 EOF（超期/已退出返 `409 STDIN_CLOSED`，Safe Mode 下 `adHocCommand` 返 `409 SAFE_MODE`）。
   - `GET /api/workspaces/:wsId/checks/runs/:runId/events`：绕过短请求 `activeFileRequests` 阻塞计数，直接由 `CheckService.streamRunEvents` 推送实时 `snapshot / chunk / done` SSE 帧并在关闭 Core 时统一回收。
4. **Desktop 窄桥与 Web ANSI 终端前端（`desktop` + `web`）**：
   - `check-bridge.ts` 与 `preload.cjs` 新增 `checkSubscribe / checkUnsubscribe`（上限 16 路）与 `subscribeCheckRunEvents`、`startWorkspaceTerminal`、`writeWorkspaceCheckStdin`。
   - [ansi-render.ts](../../apps/web/src/workspace-dock/ansi-render.ts) 纯净解析安全 SGR 状态为着色 `<span>`，页面 `innerText` 零 `\x1b[` 控制符泄漏。
   - [CheckRunnerPane.tsx](../../apps/web/src/workspace-dock/components/CheckRunnerPane.tsx) 与 [TerminalInputBar.tsx](../../apps/web/src/workspace-dock/components/TerminalInputBar.tsx) 以实时 SSE 订阅替代 150ms 轮询，提供工作区快捷命令栏（含 `↑`/`↓` 历史与高危内联确认条）及运行中进程交互 `stdin` 输入与 EOF / 中止控制。

## 2. 安全边界与失败路径核验矩阵

- **CSP 与 XSS 免疫**：CodeMirror 6 完全离线本地 ESM 打包、零网络请求；ANSI 输出先经服务端 `sanitizeAnsiSgrOnly` 脱敏过滤再经前端纯文本 + `<span className>` 映射渲染，绝不使用 `dangerouslySetInnerHTML`。
- **路径逃逸与 Safe Mode**：`terminal` 接口非法 `cwd`（`../`、Junction）拒绝启动；`ExtensionSettings.safe()` 开启期间禁止发起与输入临时终端命令。
- **高危命令门禁与孤儿清理**：含高危模式的命令未经 `confirmedHighRisk: true` 必拒 `409`；取消运行、`\x03` 或停机清理 `killProcessTree` 后残留子进程 `0`。
