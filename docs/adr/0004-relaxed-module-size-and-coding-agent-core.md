# ADR-0004: 放宽单文件机械行数红线并升级工业级 Coding Agent 核心引擎

- **状态**：已采纳（2026-12-06）
- **决策人**：产品与工程联合决议

## 背景

在 Porta 3.0（阶段 025–031）高速演进后，严厉架构审计暴露出两条制约工程可维护性与实际 Coding Agent 实战能力的结构性债：

1. **500 行单文件死线引发反向伤害**：
   - `ChatZone.tsx`（497 行）、`relay-gateway/index.ts`（498 行）、`pipeline-service.ts`（497 行）、`InfiniteCanvasView.tsx`（496 行）与 `store.ts`（490 行）被迫卡死在 500 行边缘。
   - 为压低行数出现两类反模式：其一是在 TSX 中强行单行压缩多段逻辑（降低可读性）；其二是从 `@hlhaya-porta/contracts` 再造 5–14 行的纯重导出包装文件（`packages/core/src/{diff-hunks,lorebook-engine,tweaks-html,v3-exports}.ts`）或在组件边界平铺透传 40 余个 Props。
   - 同时 `apps/web` 全量静态打包五个工作区，导致主 bundle 达到 `~667 kB` 触发 Vite 大块告警。
2. **内置 Coding Agent 工具链与主流标杆存在代际差**：
   - 仅有全文覆盖式 `propose_file`（上限 `128 KiB`），改 2 行代码需重写整份文件，既浪费 Token 又易漏改，且无法安全删除文件；
   - 缺失 `grep_search`（正文搜索）、`find_files`（文件发现，且旧符号枚举硬上限 `350` 文件）、`list_directory` 树形浏览与 `git_status / git_diff`；
   - `propose_check` 仅支持预先写死的 `profileId`，Agent 无法按排查需要发起带审批的临时命令；
   - `ToolLoop` 仅允许 `8` 步串行执行、无只读并发加速、缺少带恢复提示的精准报错与重复失败死循环防线。

## 决策

1. **分级模块化治理规范**：
   - 业务源码推荐 **≤ 500 行**，L2 门禁软警戒线调整为 **800 行**（调用 `repo-release-check.ps1 -MaxFileLines 800`），硬上限 **1,000 行**；
   - 严格以**职责内聚与可测性**作为拆分依据，严禁为凑行数压缩排版或创建无业务逻辑的纯透传包装文件；
   - `ChatZone -> ChatComposer` 等高密度边界以语义分组接口取代 40+ 扁平 Props 透传；
   - `App.tsx` 与 `StudioZone.tsx` 对非首屏工作区、重型视图与弹窗全面启用 `React.lazy` 路由代码分割与错误边界兜底。
2. **重构工业级 Coding Agent 核心引擎（`capability-bus` + `core`）**：
   - 引入补丁优先的 `edit_file`（多处精确替换、行号冲突诊断、保留 CRLF/BOM、LCS 多 Hunk 最小化 diff 预览）、可撤回 `delete_file`、升级版 `propose_changeset`（`2–24` 文件混合修改/创建/删除）及 `1 MiB` 文本上限；
   - 补齐 `grep_search`（优先走 Git 尊重 `.gitignore`、正则 ReDoS 拦截与 `.env`/密钥脱敏）、`find_files`（`10,000` 文件上限）、`list_directory`（支持递归树）、`git_status` 与 `git_diff`；
   - 将 [ADR-0003](./0003-resilience-security-and-context-engineering.md) 的常驻 `eager` 工具上限由 `≤ 10` 适度上调至 `≤ 16`（覆盖 14 个核心 Coding Agent 内置原语，外部 MCP、`read_skill`、`git_history`、`git_detail` 保持延迟加载）；
   - 新增经审批门禁与防篡改校验的临时命令工具 `propose_command`（含高危命令风险标签与 `16 KiB` 头 + `48 KiB` 尾滚动截断，不再因输出超限 `taskkill`）；
   - 将 `ToolLoop` 默认步数上限提升至 **32 步**（可配 `1..40`），对连续只读工具自动开启最多 **6 路并发**（写与审批工具保持严格串行栅栏），注入结构化纠错提示与 **连续 5 次同构失败防死循环熔断（`TOOL_LOOP_STALLED`）**。

## 后果与约束

- 安全基线只升不降：所有新工具严格受 `Workspace` `lstat + realpath` containment、`.env`/密钥脱敏、前像 SHA-256 防竞态与 `Safe Mode` 门禁约束；
- 暂不引入重量级外部编辑器与原生 PTY 编译依赖，保留在紧随其后的 **Stage 034** 经决策确认后接入。
