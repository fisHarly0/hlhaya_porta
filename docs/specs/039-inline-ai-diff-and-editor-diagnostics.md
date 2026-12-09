# 039 · 引用查找、工作区诊断、内联 AI Diff 审批与问题面板

- **分支**：`feat/039-inline-ai-diff-and-editor-diagnostics`
- **状态**：已合入主线

## 目标与架构边界

1. **只读符号引用与受控诊断引擎（`packages/capability-bus/src/workspace-diagnostics.ts`）**：
   - `findWorkspaceReferences`：基于 `collectWorkspaceFiles` 对代码后缀执行精确标识符边界匹配，标注声明行并跳过 `node_modules`/`dist`/隐藏目录，按 `limit` 截断。
   - `collectWorkspaceDiagnostics`：内置 JSON 语法错行/列定位，并仅在工作区内存在 `tsconfig.json` 与本地 `node_modules/typescript/bin/tsc` 且非 Safe Mode 时以 `process.execPath` + `ELECTRON_RUN_AS_NODE=1`（`shell: false`、15s 默认/30s 最大超时、路径逃逸过滤、输出凭据脱敏、最多 200 条）执行本地 `tsc --noEmit --pretty false`。
   - 将 `find_references` 与 `workspace_diagnostics` 登记为 `READ_ONLY_TOOLS` 供主 Agent 与只读协同复用。
2. **Core HTTP 与桌面窄桥（`packages/core/src/{file-inputs,workspace-files}.ts`、`desktop/src/session-bridge.ts`、`preload.cjs`）**：
   - 新增 `/api/workspaces/:wsId/findReferences` 与 `/api/workspaces/:wsId/diagnostics` 及 `window.porta.findWorkspaceReferences` / `workspaceDiagnostics`（同步更新 `electron-runner.mjs` 方法键白名单）。
3. **Web IDE 审批与问题栏（`apps/web/src/workspace-dock/`）**：
   - 懒加载 `InlineDiffReviewPane.tsx` 嵌入 `PreviewEditorPane.tsx`，直接展示 AI 待审提案分块 Diff 并支持在编辑器原地「批准并应用提案」或「拒绝提案」。
   - 新增可折叠 `ProblemsBar.tsx` 接入 `WorkspaceDock.tsx`，仅由用户手动点击「运行诊断」触发，点击错误/警告条目直跳对应文件行号。
