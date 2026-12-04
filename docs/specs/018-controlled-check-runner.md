# 018：工作区受控验证运行台与报错直达修复闭环（Controlled Check Runner）

## 1. 背景与目标

在完成 `016` 会话工作台深水区与 `017` 智能上下文引擎及多文件原子变更集后，用户在修改工作区代码后的下一步高频动作是在受控沙盒内运行类型检查（`tsc`）、单元测试（Node Test / Vitest / Pytest / Go / Cargo）或静态检查（ESLint），并将编译或测试报错快速喂回当前对话完成修复。

本阶段在不引入自由终端（无任意 Shell 注入风险、无主画布平铺杂乱表单）的前提下，于右侧共享 `WorkspaceDock` 增加按需切换的 **「验证台（Checks）」** 视图：

1. **显式批准的受控检查执行**：仅允许执行宿主配置或用户在当前授权工作区显式批准登记的检查配置（固定绝对路径可执行文件 + 显式参数数组、`shell: false`、纯净白名单环境变量、严格绑定工作区根目录、超时保护与 Windows `taskkill /t /f` / POSIX 进程组干净回收）。
2. **流式干净输出与中途终止**：实时增量回传 stdout/stderr 输出，自动剥离 ANSI/OSC 危险终端控制序列并执行敏感串脱敏，支持随时一键终止整棵检查进程树且零孤儿进程残留。
3. **报错栈智能解析与直达修复闭环**：自动解析 TypeScript (`tsc`)、Node Test / Vitest、ESLint、Python、Rust、Go 常见 `filepath:line:col` 诊断位置，生成可点击定位芯片（点击即在右侧文件浏览区打开目标文件并定位对应行）；当 `exitCode !== 0` 时，支持一键 **「发送失败摘要到当前对话」**，自动提取脱敏报错摘要及关联报错行周边的受控源码选区（含精确磁盘 `sha256`）送入对话输入舱。

## 2. 安全与架构边界

- **零 `shell: true`**：`packages/capability-bus/src/check-runner.ts` 严格校验 `path.isAbsolute(program)` 且目标可执行文件真实存在，以 `spawn(program, args, { shell: false, windowsHide: true, cwd: workspace.root })` 启动。
- **纯净环境变量**：仅透传系统运行必需的最小环境变量白名单（`PATH`、`SystemRoot`、`WINDIR`、`TEMP`、`TMP`、`HOME`、`USERPROFILE`、`LANG`），并固定注入 `CI=1`、`NO_COLOR=1`、`FORCE_COLOR=0` 防止交互式挂起与控制码污染；绝不泄露守护进程 `bootToken` 或任何渠道凭据。
- **进程树零残留**：取消运行、超时或守护进程退出（`close()`）时，Windows 下执行 `taskkill.exe /pid <pid> /t /f` 并等待子进程 `close` 事件完成后再结算状态，确保收尾存活子进程数为 `0`。
- **路径越界防护**：报错位置解析器将绝对路径或相对路径统一归算至当前 `workspace.root` 内部，拒绝任何 `..` 逃逸或受保护敏感路径（如 `.env`），一键送入对话的源码选区严格读取当前磁盘字节并计算 `sha256`。
- **渐进式披露 UI 铁律**：六个主分区画布零新增常驻面板；验证台收纳于右侧按需展开的 `WorkspaceDock` 顶栏分段切换（`文件浏览 | 验证台`），新建自定义检查入口收纳于按需弹出的 `<SettingsDialog>` 模态窗。

## 3. 核心契约与接口

- **共享契约**（`packages/contracts/src/check-runner.ts`）：
  - `CheckProfileSummary`：`{ id, label, program, args, timeoutMs, source: 'host' | 'workspace' }`
  - `RegisterCheckProfileInput`：`{ id, label, program, args, timeoutMs? }`
  - `CheckDiagnosticLocation`：`{ relativePath, line, column?, label, message? }`
  - `CheckRunSnapshot`：`{ runId, workspaceId, profileId, profileLabel, status, startedAt, finishedAt?, durationMs, exitCode, output, truncated, locations }`
  - `CheckFailureHandoff`：`{ runId, workspaceId, workspaceRoot, profileLabel, promptText, selections }`
- **守护进程路由**（`packages/core/src/check-service.ts`）：
  - `GET /api/workspaces/:id/checks`：列出当前工作区的登记检查配置与最近运行快照
  - `POST /api/workspaces/:id/checks/profiles`：显式登记或更新工作区级受控检查配置
  - `POST /api/workspaces/:id/checks/profiles/:profileId/delete`：移除工作区级登记配置（宿主级只读配置不可删除）
  - `POST /api/workspaces/:id/checks/run`：启动指定 `profileId` 的受控检查子进程并返回初始 `running` 快照
  - `GET /api/workspaces/:id/checks/runs/:runId`：轮询实时增量输出、耗时与解析出的报错位置
  - `POST /api/workspaces/:id/checks/runs/:runId/cancel`：终止整棵检查子进程树并等待进程彻底退出
  - `POST /api/workspaces/:id/checks/runs/:runId/handoff`：生成失败摘要与关联文件报错行前后的 `WorkspaceSelection`（含实时 `sha256`）
- **桌面具名窄桥**（`apps/desktop/src/check-bridge.ts`）：
  - `workspaceChecks`、`saveWorkspaceCheckProfile`、`deleteWorkspaceCheckProfile`、`startWorkspaceCheck`、`getWorkspaceCheckRun`、`cancelWorkspaceCheckRun`、`handoffWorkspaceCheckFailure`

## 4. 验收条件

1. **受控检查登记、流式日志与手动中止零孤儿进程**：在工作区登记长耗时脚本检查，验证运行期间实时流式刷新输出与耗时，点击「停止检查」后状态转为 `cancelled`，且其派生的子进程 PID 在操作系统中 100% 退出。
2. **控制序列剥离与多语言报错位置定位**：运行输出含 ANSI 颜色码及 `filepath(line,col)` / `filepath:line:col` 报错时，输出区无乱码控制符，生成可点击定位芯片；点击芯片自动切回文件浏览区并滚动选中目标行。
3. **一键送入对话修复闭环**：检查失败（`exitCode !== 0`）后点击「发送失败摘要到当前对话」，自动切至对话区填入脱敏错误摘要并挂载带 `sha256` 的报错行源码选区，模型据此提交补丁经批准落盘后再次运行检查转为 `passed`（`exitCode === 0`）。
