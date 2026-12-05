# 031：对话多模同屏竞技场、高阶世界书、网关缓存热力看板与 `3.0.0` 正式封版

- **所属阶段**：Stage 6（旗舰能力补完 + 千级画布/高负载性能验收 + Windows `3.0.0` 安装包与便携版净室封版）
- **前置依赖**：`030` 已快进合入 `main` 且 AOCI 四类漂移全为 `0`
- **开发工作树**：`F:\hlhaya_porta-worktrees\feat-031-arena-lorebook-and-v3-release`（分支 `feat/031-arena-lorebook-and-v3-release`）
- **必读本机参考文件**：
  - `D:\AAA PROJECT\别人的项目\cherry-studio\`（Apache-2.0，一问多模并排对比交互思路参考，严禁拷入其重型多栏边框）
  - `D:\AAA PROJECT\别人的项目\sub2api-cost-console\` 与 `CodexBar`（MIT，Prompt 缓存命中省钱统计口径与热力日历参考）
  - 本仓现有文件：`docs/specs/024-perf-polish-and-v2-release.md`、`packages/core/src/persona-store.ts`、`packages/core/src/usage-ledger.ts`、`scripts/release-windows.ps1`、`scripts/release-layout.mjs`、`scripts/release-verify.ps1`

---

## 1. 阶段目标与可观测交付

1. **对话区「一问多模同屏竞技场（Multi-Model Arena）」**：
   - 在对话底部极简输入舱点击模型胶囊右侧的「并排对比（`+`）」图标，可同时勾选 `2` 或 `3` 个已配置渠道模型开启同屏竞速；
   - 发送一条消息后，全部候选模型统一经由 `Switchboard`（共享日预算熔断与故障回退）并行发起流式生成，在对话舞台并排渲染 `2–3` 列无框羽量级流式卡片（底部微弱显示各列首字延迟 `TTFT`、输出速率与本次预估花费）；
   - 用户点击任意一列的 **「采纳为主线回复」**，该列即成为当前会话正史主干（后续追问只携带被采纳分支上下文，节省 Token），其余未采纳列不丢弃，自动折叠归档为当前楼层的候选平行分支，随时可点开回看或分叉（Fork）新会话。
2. **高阶世界书引擎（Lorebook Pro）与气泡显示正则**：
   - 基于 `029` 已落地的 `personas` 与 `lorebook_entries` 表，在 `packages/core/src/lorebook-engine.ts` 实现工业级开放标准世界书装配器（零外部 GPL 代码，纯 TypeScript 独立实现）：
     1. **触发模式**：支持 `constant = 1` 常驻激活、大小写不敏感子串关键词匹配、以及安全受限正则 `/pattern/flags` 匹配；
     2. **防死循环递归扫描**：激活词条的 `content` 若开启 `recursive = 1`，可继续唤醒其它词条，强制维护 `visitedIds: Set<string>` 且硬上限 `maxDepth = 3`；
     3. **精确楼层深度注入（`@Depth N`）与作者注释（`Author's Note`）**：支持 `before_char`、`after_char` 以及在距离最新用户消息倒数第 `N` 层精准插入词条或 `authors_note`，大幅提升长篇故事设定遵循度；
     4. **Token 预算优先级裁剪**：当激活词条总估算 Token 超出预算（默认 `2,048` Tokens，可调）时，严格按 `priority_order` 升序保留高优先级设定，并在界面给出透明激活词条微标（点击可查看本轮实际命中了哪几条世界书）；
     5. **仅显示正则（Display Regex）**：支持在前端渲染气泡时对特定叙事标记（如心理活动、状态栏折叠块）做纯视觉排版替换，绝不污染底层 SQLite 原始消息记录。
3. **工程工作区「行级 Diff Hunk 逐块采纳 / 退回」与网关「缓存省钱热力看板」**：
   - 在右侧工作区抽屉（`WorkspaceDock`）查看文件改动时，新增 **逐块（Per-Hunk）审批操作**：允许对同一个文件的第 1 处 Hunk 点「保留」、第 2 处 Hunk 点「退回原状」，告别整文件全盘接受或全盘回滚的粗糙体验；
   - 在 `中转路由（Relay Hub）` 顶部新增极简 **90 天调用与缓存省钱热力图（Cache-Savings Heatmap）**：基于 `usage_logs` 汇总每日总花费、缓存命中输入 Token 占比与因 Prompt Caching 实际省下的美元估算额（`savedUsd`）。
4. **全仓高负载基准压测与 `hlhaya_porta 3.0.0` 正式安装包封版**：
   - 升级全仓版本号至 **`3.0.0`**（根 `VERSION` 与全部 8 个子包 `package.json`）；
   - 扩展高负载自动化性能基准套件，覆盖千级画布节点、万级消息检索、五千条计费热力聚合与百条递归世界书匹配；
   - 更新 `scripts/release-verify.ps1` 至 `3.0.0` 验收标准（含内置 LGPL `ffmpeg.exe` 自检与离线测试帧合成校验），产出并实机跑通 `hlhaya-porta-3.0.0-setup-x64.exe` 净室安装、三次冷启动、托盘驻留、`porta.cmd` CLI、`porta mcp-serve` 与干净卸载全套门禁。

---

## 2. 关键技术选型与取舍记录表

| 决策点 | 选定方案 | 为什么选它 | 放弃的替代方案及承受的代价 |
| :--- | :--- | :--- | :--- |
| 多模竞技场数据结构 | 复用现有 `sessions / messages / runs` 树形谱系：同一条 `user_message_id` 下并行挂载 2–3 条候选 `assistant` 消息（带 `arena_group_id` 与 `selected_in_arena` 标记） | 无需另建一套割裂的“竞技场专用消息表”，采纳任意一列后天然兼容现有的会话分叉（Fork）、FTS5 全文搜索与上下文压缩 | 放弃仅在前端内存暂存对比结果（刷新即丢）；代价是在组装下一轮历史消息时需过滤掉同 `arena_group_id` 中未被采纳的落选候选列 |
| 世界书正则安全防护 | 编写轻量安全正则校验器 `isSafeLorebookRegex(pattern)`（拒绝嵌套量词 `(a+)+`、反向引用与超 256 字符表达式，且单条扫描输入截断在最近 `8,000` 字符窗口内） | 防止用户导入第三方复杂角色卡时因恶意或低劣正则引发 Node 主线程 ReDoS 正则灾难性回溯卡死 | 放弃无限制执行任意复杂 JS `RegExp`；对被判定为存在回溯风险的表达式自动降级为字面量子串匹配并在词条旁给出温和提示 |
| Hunk 级局部回滚实现 | 基于本仓受管工作区快照与纯函数 Unified Diff Hunk 反向补丁 `applySingleHunkReverse`（写前先做上下文行精确匹配校验并登记 `file-ledger`） | 不依赖外部 `git apply` 处理未跟踪文件，且写前校验上下文行不一致时立即拒绝防误伤并发编辑 | 放弃无校验行号硬覆盖；当用户在外部编辑器同时改了同一行导致 Hunk 上下文漂移时，自动提示刷新最新 Diff |

---

## 3. 要新建与修改的文件清单表

| 文件路径（相对仓库根） | 动作 | 职责说明 | 行数上限 |
| :--- | :--- | :--- | :--- |
| `docs/specs/031-multi-model-arena-lorebook-pro-and-v3-release.md` | 新建 | 仓库内正式 3.0 封版规格存档 | <= 220 行 |
| `packages/contracts/src/arena.ts` | 新建 | 定义多模竞技场请求 `ArenaTurnRequest`、候选列状态 `ArenaCandidateState`、行级 `DiffHunkItem` 与网关缓存热力统计 `CacheSavingsSummary` | <= 180 行 |
| `packages/contracts/src/index.ts` | 修改 | 导出 `./arena.js` | <= 140 行 |
| `packages/core/src/lorebook-engine.ts` | 新建 | 高阶世界书匹配与注入纯函数引擎：常驻/关键词/防 ReDoS 安全正则、`maxDepth = 3` 防环递归、`@Depth N` + `Author's Note` 插入与 `priority_order` Token 预算截断 | <= 320 行 |
| `packages/core/src/arena-service.ts` | 新建 | 编排 `2–3` 路模型并行流式运行、绑定同一 `arenaGroupId`、记录每路 TTFT/花费，以及 `selectArenaWinner` 幂等切换正史分支 | <= 280 行 |
| `packages/core/src/diff-hunks.ts` | 新建 | 将文件前后快照拆解为独立 `DiffHunkItem[]` 并提供带上下文一致性校验的单 Hunk 采纳/回退纯函数 | <= 240 行 |
| `packages/core/src/usage-ledger.ts` & `insight-routes.ts` | 修改 | 新增 90 天按日聚合花费、缓存命中率与 `savedUsd`（按模型标准输入单价减去缓存命中单价差额计算）查询接口 | <= 420 行 |
| `apps/web/src/zones/chat/ArenaComparisonRow.tsx` | 新建 | 无框极简 2–3 列同屏流式对比组件：底部展示微弱耗时/花费指标、「采纳为主线回复」胶囊与已归档候选切换抽屉 | <= 280 行 |
| `apps/web/src/zones/chat/LorebookEditorPanel.tsx` | 新建 | 故事模式高阶世界书与作者注释编辑面板：支持词条递归开关、`@Depth` 深度选择、优先级排序与本轮命中词条高亮诊断 | <= 320 行 |
| `apps/web/src/zones/chat/DiffHunkViewer.tsx` | 新建 | 工作区文件逐块 Diff 审阅器：每块 Hunk 顶部悬停浮现轻巧的「保留此块 / 退回此块」无框按钮 | <= 260 行 |
| `apps/web/src/zones/relay-hub/CacheSavingsHeatmap.tsx` | 新建 | 90 天极简方块热力日历 + 缓存累计省钱摘要条（适配书页日/云白夜/终端黑夜三套语义阶梯色） | <= 220 行 |
| `VERSION` & 全仓 8 个 `package.json` | 修改 | 版本号统一从 `2.0.0` 升级至 `3.0.0` | — |
| `scripts/release-verify.ps1` | 修改 | 第 38 行版本门禁升级为 `'3.0.0'`；新增内置 `resources\portable-ffmpeg\bin\ffmpeg.exe` 与 `ffprobe.exe` 版本、LGPL 非 GPL 配置断言及离线 1 秒测试视频合成自检 | <= 175 行 |
| `CHANGELOG.md` & `README.md` & 4 处致谢名录 | 修改 | 编写完整的 `3.0.0` 发布说明，更新架构全景与全部开源致谢清单（补充 `cherry-studio`、`sub2api-cost-console`、`CodexBar` 等） | <= 450 行 |
| `packages/core/test/lorebook-arena-and-hunks.test.ts` | 新建 | 覆盖世界书互引死循环免疫（A<->B 递归不挂死）、`@Depth` 精确楼层落点、ReDoS 危险正则降级、多模竞技场采纳后下一轮上下文纯净度及单 Hunk 精确回退测试 | <= 360 行 |
| `packages/core/test/v3-scale-benchmark.test.ts` | 新建 | 3.0 全量高负载性能压测门禁（含 800 节点 + 1000 连线画布事务、1.2 万条消息 FTS5、5200 条计费热力聚合、120 条递归世界书扫描） | <= 260 行 |
| `apps/desktop/test/e2e-031-arena-lorebook-v3.test.mjs` | 新建 | Electron 真窗全链路验收：测双模并排竞速流式输出与择优采纳、高阶世界书递归命中微标、单 Hunk 回退与网关缓存热力图渲染 | <= 360 行 |

---

## 4. 核心函数签名与性能硬指标表

### 4.1 关键函数签名表

| 所在文件 | 函数签名 | 职责与调用方 |
| :--- | :--- | :--- |
| `packages/core/src/lorebook-engine.ts` | `evaluateLorebook(input: { messages: { role: string; text: string }[]; entries: LorebookEntryRecord[]; authorsNote: string; authorsNoteDepth: number; tokenBudget: number }): LorebookEvaluationResult` | 执行常驻 + 关键词/安全正则 + 最多 3 层防环递归匹配，按 `priority_order` 裁剪预算，输出带精确插入楼层的提示词片段与 `matchedEntryIds[]` |
| `packages/core/src/arena-service.ts` | `startArenaTurn(req: ArenaTurnRequest): Promise<{ arenaGroupId: string; candidates: { runId: string; model: string; assistantMessageId: string }[] }>` | 在同一 `userMessageId` 下并发拉起 2–3 个受 `Switchboard` 预算保护的模型流，任一单列上游报错仅标记该列失败，绝不拖垮其余正常列 |
| `packages/core/src/arena-service.ts` | `selectArenaWinner(input: { sessionId: string; arenaGroupId: string; winnerMessageId: string }): void` | 原子标记 `winnerMessageId` 为正史回复，确保后续 `buildSessionContext` 仅纳入赢家列 |
| `packages/core/src/diff-hunks.ts` | `revertSingleDiffHunk(input: { currentText: string; hunk: DiffHunkItem }): { ok: true; nextText: string } \| { ok: false; reason: 'HUNK_CONTEXT_DRIFT' }` | 严格核对目标行前后的上下文行与新旧内容完全吻合后，仅将该 Hunk 还原为修改前文本 |

### 4.2 `3.0.0` 高负载性能基准硬门禁表（`v3-scale-benchmark.test.ts`）

| 压测场景 | 数据规模 | 通过阈值（P95 耗时上限） |
| :--- | :--- | :--- |
| 会话列表分页 + FTS5 全文检索 | `120` 个会话、`12,000` 条消息 | `< 50 ms` |
| 无限画布批量移动组与视口裁剪 | `800` 个节点、`1,000` 条连线、`20` 个组 | 单次 `applyCanvasOpsPure` `< 16 ms` |
| 网关 90 天费用与缓存命中热力聚合 | `5,200` 条 `usage_logs` 账本记录 | `< 80 ms` |
| 高阶世界书递归与正则扫描 | `120` 条词条（含 `40` 条安全正则 + 互引环） | 单轮评估 `< 10 ms` |
| 桌面冷启动首屏可交互（`release-verify.ps1`） | 净室安装 `Porta.exe` 连续 3 次冷启动 | 首屏渲染均达标且托盘空闲内存平稳无泄漏 |

---

## 5. `3.0.0` 正式打包与磁盘空间防爆操作规程（极重要）

1. **打包前 `F:` 盘空间预检与安全清理（严格执行总纲 `R-02` / `P-01`）**：
   - 在运行根构建与 `scripts/release-windows.ps1` 之前，先执行 PowerShell 检查 `(Get-PSDrive F).Free / 1GB`；
   - 清理 `F:\dev\build\hlhaya_porta\` 下旧版（如 `2.0.0` 或早期中间阶段已验证完毕）的非活跃构建缓存目录，确保 `F:` 可用空间 **`>= 3.8 GB`**（因为解压 Electron + MinGit + LGPL FFmpeg + NSIS 临时目录峰值约需 `1.4 GB`，`release-windows.ps1` 的 `finally` 块会在安装包生成后自动回收临时目录）。
2. **构建与净室实机验证标准命令序列**：
   - 第一步：设置 `$env:HLHAYA_PORTA_BUILD_ROOT = 'F:\dev\build\hlhaya_porta\active'`，执行全仓 `pnpm run build`、`pnpm run typecheck`、`pnpm test`；
   - 第二步：运行 `impeccable detect --json apps/web/src` 确认输出 `[]`（0 告警），运行全仓行数扫描确认所有 `.ts / .tsx / .css <= 500` 行且零 Emoji；
   - 第三步：运行 `pwsh -NoProfile -File scripts/release-windows.ps1 -BuildRoot F:\dev\build\hlhaya_porta\active -OutputRoot F:\dev\build\hlhaya_porta\release-v3` 生成 `hlhaya-porta-3.0.0-win-x64\hlhaya-porta-3.0.0-setup-x64.exe`、`portable\Porta.exe`、`portable\resources\portable-git`、`portable\resources\portable-ffmpeg`、`portable\sources\*` 与 `SHA256SUMS.txt`；
   - 第四步：运行 `pwsh -NoProfile -File scripts/release-verify.ps1 -ReleaseDir F:\dev\build\hlhaya_porta\release-v3\hlhaya-porta-3.0.0-win-x64` 完成：
     - 顶层与逐文件 SHA-256 清单核验、零符号链接/硬链接核验；
     - 非空目录拒绝安装（退出码 `3`）与 Junction 重解析点拒绝安装（退出码 `4`）负向安全测试；
     - 净室沙盒静默安装、PE 图标 7 尺寸核验、内置 `git.exe` 离线建仓核验、**内置 LGPL `ffmpeg.exe` 非 GPL 配置断言与离线合成测试 MP4 核验**；
     - 连续 3 次桌面真窗冷启动与本地端口/用户数据隔离核验；
     - 静默卸载后确认程序文件 100% 移除、用户自建文件保留、SQLite 用户数据目录完好无损。
3. **最终合流与 AOCI 零漂移封板**：
   - 运行元仓 `repo-release-check.ps1 -Level L2` 取得 `PASS=9, WARN=0, FAIL=0`；
   - 将 `feat/031-arena-lorebook-and-v3-release` 快进（`--ff-only`）合入 `D:\AAA PROJECT\hlhaya_porta` `main`；
   - 紧跟一笔仅包含 `.aoci/` 与 `aoci.txt` 的独立提交，验证 `verify` 与 `check` 四类漂移全为 `0`、全系统残留测试子进程数为 `0`、严禁执行 `git push`。
