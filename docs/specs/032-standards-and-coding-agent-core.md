# 032–033 · 模块体积治理重构、前端代码分割与工业级 Coding Agent 核心引擎

- **状态**：已合入实施（对应 [ADR-0004](../adr/0004-relaxed-module-size-and-coding-agent-core.md)）
- **所属分支**：`feat/032-standards-and-coding-agent-core`

## 1. 长程整改总路线图（032–037）

| 阶段 | 主题 | 核心目标 | 状态 |
| :--- | :--- | :--- | :--- |
| **032** | 模块治理松绑与代码分割 | 500/800/1000 分级行限、清理纯透传包装文件、Prop 分组、`React.lazy` + `ZoneErrorBoundary` 消除 Vite >500kB 告警 | 本批交付 |
| **033** | 工业级 Coding Agent 核心 | `edit_file`、`delete_file`、混合 `changeset(24)`、`grep_search`、`find_files`、`list_directory`、`git_status/diff`、`propose_command`、`ToolLoop(32步/6并发/防死循环)`、`1 MiB` 上限 | 本批交付 |
| **034** | 专业代码编辑器与真交互终端 | 右侧 WorkspaceDock 替换 `<textarea>` 为轻量专业代码编辑器；验证台扩展交互式受控命令终端流 | 规划待确认 |
| **035** | 酒馆动态拼装与真 SSE 竞技场 | 移除 `[TAVERN_MODE]` 用户消息重复落库、`@Depth N` 真实消息数组插槽、桌面端历史编辑/Swipe、竞技场真 SSE 流与工具支持 | 规划中 |
| **036** | RAG ANN 索引与创作工坊工业化 | `KnowledgeVault` SQLite ANN 分块索引与代码 AST 切分；本地 ONNX 人像抠图与时间轴实时 Scrub/硬字幕烧录 | 规划中 |
| **037** | 真实上游实战矩阵与增量分发 | 覆盖真实 `new-api` / `one-api` / 本地 ComfyUI 兼容性与异常处理套件；安装包体积瘦身、增量更新与签名准备 | 规划中 |

---

## 2. 本批交付规格与接口契约

### 2.1 Stage 032（治理重构、包装瘦身、Prop 分组与前端分割）

1. **规则对齐**：`AGENTS.md` 与 `docs/standards.md` 升级为 **推荐 ≤ 500 行、L2 软警戒 800 行（`-MaxFileLines 800`）、硬上限 1,000 行**；禁止纯透传碎文件。
2. **清理纯透传包装**：将 `hyperframes-service.ts` 与 `packages/core/src/index.ts` 直接改为从 `@hlhaya-porta/contracts` 导入与再导出，删除 `packages/core/src/{diff-hunks,lorebook-engine,tweaks-html,v3-exports}.ts` 4 个 5–14 行纯透传文件，保持 `@hlhaya-porta/core` 全部公开导出符号零丢失。
3. **Prop 分组**：将 `ChatZone -> ChatComposer` 40+ 扁平 Props 收敛为 `session` / `draft` / `attachments` / `contextMenu` / `actions` 五个语义对象，并恢复被压行的 TSX 可读格式。
4. **代码分割与故障隔离**：
   - 新增 `apps/web/src/shared/ZoneErrorBoundary.tsx` 提供分区分块/渲染异常兜底与重置按钮；
   - `App.tsx` 对 `GitVaultZone`、`StudioZone`、`RelayHubZone`、`LiveExtensions`、`ExtensionsPreviewZone`、`WorkspaceDock`、`AcknowledgmentsModal`、`IconPickerModal`、`QuickAskBar` 启用 `React.lazy`；
   - `StudioZone.tsx` 对 `InfiniteCanvasView`、`TimelineWorkspace`、`LiveStudio`、`SketchAnnotateModal` 启用 `React.lazy`；
   - 构建产出禁止触发 Vite `> 500 kB` 单块告警。

### 2.2 Stage 033（工业级 Coding Agent 工具链与循环编排）

1. **补丁与删除引擎（`capability-bus` + `contracts`）**：
   - `CapabilityFault` 扩展 `detail?: string` 与 `hint?: string`；`FileSnapshotRecord` 支持 `afterSha256: string | null`；文本读写与提案上限提升至 `1 MiB`（`1024 * 1024`，`git-patch.ts` 提交详情预览维持 `128 KiB` 阈值）。
   - 新增 `applySearchReplaceEdits`：严格验证唯一匹配或 `replaceAll`、行号定位报告（`TARGET_NOT_FOUND` 附最接近行提示、`AMBIGUOUS_TARGET` 附匹配行号、`OVERLAPPING_EDITS` 阻断交叠），保持原文件 CRLF 与 UTF-8 BOM；`preview()` 改用分块 LCS 聚合连续 `<= 6` 行间隙为多 Hunk 最小 unified diff。
   - `Workspace` 新增 `proposePatch`、`proposeDelete`（写入备份 blob 后执行删文件并可经 `FileLedger` 撤回恢复）；`read()` 支持最多 `800` 行、`46,000` 字符窗口；`propose_changeset` 支持 `2–24` 个文件混合创建/局部补丁/整文覆盖/删除。
2. **全景代码与 Git 侦察（`workspace-search.ts` + `workspace-symbols.ts` + `git.ts`）**：
   - 取消 350 文件软天花板：`collectWorkspaceFiles` 升至 `5,000`，`find_files` 升至 `10,000`（Git 仓优先走 `git ls-files --cached --others --exclude-standard -z` 自动遵守 `.gitignore`）。
   - `grep_search` 支持目录与单文件目标、安全正则拦截（禁逆向引用/环视/嵌套量词防 ReDoS）、上下文行（`0..5`）、`glob` 过滤、8 并发与 `10s` 总限时、`.env` 过滤与每行 `redactSecrets` 脱敏。
   - `list_directory` 支持递归目录树（`maxDepth 1..3`）；`git_status` 与 `git_diff` 过滤受限文件并脱敏输出。
3. **带审批与风险标注的临时命令执行（`propose_command`）**：
   - `propose_command` 在 Safe Mode 下同时于 `execute()` 与 `apply()` 阶段硬拒绝（`SAFE_MODE`），强制校验证规 `cwd` 目录包含，生成只读风险标注 `riskHints`（`递归删除` / `Git 破坏或推送` / `远程脚本管道执行` / `提权或系统配置修改`）。
   - 批准后通过 `COMMAND_TAMPERED` 复核命令与 `resolveAdHocShell` 严格一致后在精简安全环境变量下 `shell: false` 启动解释器，支持 `1s–180s` 超时与 `{ truncate: true }`（`16 KiB` 头部 + `48 KiB` 尾部滚动保留，不再因噪音日志误杀），并做 ANSI 剥离、密钥脱敏与诊断行号 `anchors` 提取。
   - `ApprovalList.tsx` 显式展示「删除文件（可撤回）」标签以及「临时命令」指令与风险红标。
4. **编排与稳定性防线（`ToolLoop`）**：
   - `ToolLoop` 默认步数上限提升至 `32`（由 `CreateTurnRequest.maxSteps` 可选配置 `1..40`）；
   - 同批次连续只读工具（`read_file` / `list_directory` / `find_files` / `grep_search` / `search_symbols` / `git_status` / `git_diff` / `search_capabilities` / `read_skill` / `git_history` / `git_detail`）最多 **6 路并发执行**并按原序组装 `tool_result`，遇到写提案/审批/`mcp_*` 工具自动设栅栏串行；
   - 失败工具返回脱敏详情与恢复建议（含 Zod 精确字段校验路径）；连续 `3` 次相同失败触发换向提醒，连续 `5` 次触发 `TOOL_LOOP_STALLED` 自动安全中止。

## 3. 安全边界与失败路径核验矩阵

- **路径与软链/重解析点越界**：`grep_search`、`find_files`、`list_directory`、`propose_command(cwd)` 均经 `ws.locate` / `isWorkspacePathAllowed` 拦阻 `../`、Junction 逃逸与 `.env`/`.git` 受限目录。
- **Safe Mode 与命令防篡改**：Safe Mode 下拒绝 `propose_command` 提案生成与已签发提案执行；审批载荷任意改动触发 `COMMAND_TAMPERED`。
- **前像竞态与原子撤销**：`edit_file`、`delete_file` 与混合 `propose_changeset` 均验证当前磁盘前像 SHA-256；删除文件可经 `FileLedger` 撤回完整恢复。
- **性能与内存保护**：恶意 ReDoS 正则返回 `UNSAFE_REGEX`；`runProcess({ truncate: true })` 严格有界保留 `16 KiB + 48 KiB`；`Doom-Loop` 5 次同构失败立即阻断。
