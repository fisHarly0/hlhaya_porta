# 034 结束后的接续单（移交下一位 AI 接手指南）

日期：2026-12-09。截至 Stage `034` 交付完成，本地主线 `main` 处于干净已对齐状态，仅作本地 Git 提交（严禁擅自 `push`）。下一位 AI 接手前先完成只读核对，再向用户确认下一阶段方向（真实上游实战与商业分发加固 / Coding 深化 / 或原路线 `035–037`）。

---

## 1. 当前基线与实测健康度

| 指标 | 当前实测基线 | 证据 / 备注 |
| :--- | :--- | :--- |
| **主仓位置与分支** | `D:\AAA PROJECT\hlhaya_porta` · `main@c4f7595` | 业务提交 `4199124`，独立 AOCI 索引提交 `c4f7595`，未 push |
| **当前发行版本** | `3.0.0`（见 `VERSION` 与 `package.json`） | Windows 安装包/便携版净室验证基准为 Stage `031`；`034` 后未重打安装包 |
| **全仓 8 包测试** | **309/309 通过**（`fail=0, skipped=0`） | `contracts` 2 / `relay-gateway` 37 / `media-channels` 16 / `capability-bus` 55 / `core` 118 / `desktop` 40 / `web` 33 / `cli` 8（`F:\dev\cache\hlhaya_porta\v3-034-sealed-test.log`） |
| **前端代码分割** | Vite **0** 条 `> 500 kB` 单块告警 | 主 JS `318.04 kB`（gzip `107.67 kB`）；`CodeMirrorEditor` 懒分块 `346.91 kB` |
| **设计检查与 L2 门禁** | `impeccable detect` = `[]`；L2 = `PASS=9, WARN=0, FAIL=0` | `-MaxFileLines 800`；`electron.exe` 残留 = `0` |
| **AOCI 认知索引** | `volumes-v1` 已对齐，**0** 漂移、**0** E 规模不符 | `744` 条 Entry 覆盖 757 源文件（另有 13 个二进制/空/超限按规跳过） |
| **磁盘与构建/缓存根** | `F:` 可用约 `9.6 GB` | 构建 `F:\dev\build\hlhaya_porta\active`，测试/日志 `F:\dev\cache\hlhaya_porta` |

---

## 2. 接班第一步：只读核对与必读文档

### 2.1 必读入口链（读完再动手）

1. 全局开场规则：`D:\AAA PROJECT\real-vibecoding-harries\操作手册\首次打开统一流程.md` 与 `核心执行卡.md`。
2. 仓库共同契约：`AGENTS.md`（角色边界、单向依赖、commit 格式与安全红线）。
3. 工程规范与体积门禁：`docs/standards.md`、`docs/adr/0004-relaxed-module-size-and-coding-agent-core.md`。
4. 近期交付与实测台账：`docs/handoff.md`、`docs/verification.md` 顶部 `032–034` 条目。
5. 近期技术规格与路线图：`docs/specs/032-standards-and-coding-agent-core.md`（含 `032–037` 总图）与 `docs/specs/034-codemirror6-and-interactive-terminal.md`。
6. **角色确认规则**：依据 `AGENTS.md`，开工前必须确认自身扮演角色（**架构与工程主负责人** / **产品体验与界面负责人**，分别见 `docs/roles/engineering.md` 与 `docs/roles/design.md`）；若用户未明示，先询问再改代码。

### 2.2 开工只读探针命令（PowerShell 5.1）

```powershell
$repo = 'D:\AAA PROJECT\hlhaya_porta'
powershell -NoProfile -ExecutionPolicy Bypass -File "D:\AAA PROJECT\real-vibecoding-harries\操作手册\preflight.ps1" -Path $repo
git -C $repo status --short --branch
git -C $repo log -n 8 --oneline
git -C $repo worktree list
& 'E:\dev\tools\aoci-code\0.2.0-rc2\aoci.exe' check --repo $repo
```

> 注：请先在工作开始后通过 AOCI（或 `aoci_rules` + `aoci_overview`）恢复全仓上下文，再只读定位目标源码；不要把未确认的临时实验文件塞进 `D:\AAA PROJECT\` 或 C 盘。

---

## 3. 已完成阶段快照（025–034 近代主线）

| 阶段 | 核心交付 | 业务提交 | 独立 AOCI 索引 | 全仓测试 |
| :--- | :--- | :--- | :--- | :--- |
| **025** | 羽量级无框极简布局、v3 日夜系统主题、酒馆开放格式与四端致谢 | `9ba1b66` | `63f352c` | — |
| **026** | 统一媒体脊柱升级、ComfyUI 动态工作流内省与潜空间预览、视频参数吸附 | `caddc91` | `84e76a8` | — |
| **027** | 左轨五栏合流创作工坊、380ms 弹簧拖拽总线、原生拖出、快创画廊与像素工具 | `207e968` | `1f2dbce` | `278/278` |
| **028** | 原生无限画布与前后端/MCP 共享 13 类语义操作及 `baseRevision` 乐观锁 | `7b3c992` | `265114d` | `280/280` |
| **029** | 跨区统一角色卡、`@角色` 全能多参考编译、内置 LGPL FFmpeg 三轨时间线导出 | `5fa3c67` | `65460b7` | `282/282` |
| **030** | `DESIGN.md` 品牌契约注入、`Tweaks` 实时微调、离屏 `HyperFrames` MP4 芯片 | `182f2a2` | `37030ed` | `284/284` |
| **031** | 对话多模同屏竞技场、高阶世界书、单 Hunk Diff 退回、缓存热力看板与 `3.0.0` 封版 | `505d2aa` | `d0af385` | `287/287` |
| **032–033** | 500/800/1000 分级行限、纯透传清理、Prop 收敛、前端懒加载、工业级 Coding Agent 引擎 | `845d634` | `400ba56` | `302/302` |
| **034** | `CodeMirror 6` 懒加载编辑器与验证台零原生依赖受控 SSE 交互式流式终端 | `4199124` | `c4f7595` | `309/309` |

---

## 4. 关键架构边界与子系统现状

- **Monorepo 八包单向依赖**：`contracts`（零业务依赖）→ `relay-gateway` / `media-channels` / `capability-bus` → `core` → `desktop` / `cli`，以及 `web`（`apps/web`）。跨包一律从 `index.ts` 导入；`core` 绝不反向依赖 `web` 或 `desktop`；`apps/web/src/zones/<zone>/` 严禁跨区直接 import，联动走 `zone-bus` 黏性动作队列。
- **Coding Agent 核心（Stage 033）**：常驻核心工具覆盖 `read_file`（800 行/46k）、`edit_file`、`propose_file`、`delete_file`、`propose_changeset`（2–24 文件原子回滚）、`find_files`（10,000 上限，走 `git ls-files`）、`grep_search`（安全正则防 ReDoS）、`list_directory`、`search_symbols`、`git_status`/`git_diff`、`propose_command`（`Safe Mode` 三段强拒 + `COMMAND_TAMPERED` 校验）；`ToolLoop` 默认 32 步、连续只读 6 路并发保序、写操作设栅栏串行、连续 5 次同构失败 `TOOL_LOOP_STALLED` 熔断。
- **工作台编辑器与受控终端（Stage 034）**：
  - `PreviewEditorPane.tsx` 草稿态懒加载 `CodeMirrorEditor.tsx` + `codemirror-languages.ts`（MIT 8 套语法），保留只读 `.wd-code-lines` `button[data-line]` 行选区引用与 `1 MiB` / 冲突锁；
  - `CheckRunner` / `CheckService` / `CheckRunnerPane.tsx` 以纯管道实现 `256 KiB` 滚动窗口、SSE `/events`（路由必须在 `activeFileRequests` 之前拦截以免阻塞停机）、`stdin`（`16 KiB` / `\x03` 树杀 / EOF）、`Safe Mode`（`409 SAFE_MODE`）与高危命令确认（`409 HIGH_RISK_CONFIRMATION_REQUIRED`）；
  - **重要安全与宿主不变量**：`sanitizeAnsiSgrOnly` 必须先剥离 SGR 提取 plain text 进行 `redactSecrets` 脱敏再按偏移回嵌安全 SGR 与 `\x1b[0m`（防止 `\x1b[...m` 末尾 `m` 破坏正则词边界导致凭据漏脱敏）；`apps/desktop/src/host.ts` 环境变量白名单及 `capability-bus/src/{check-runner,process}.ts` 必须保留 Windows `PATHEXT` 与 `COMSPEC` 透传和兜底（否则无控制台 Electron 子进程下 PowerShell 5.1 `-Command` 会静默 exit 0 早退）。

---

## 5. 待办路线图与商业化缺口（从哪里接手）

当前产品作为个人重度 Coding 与创作工作台已高度可用，但距离**公开商业化工程商品**仍缺以下核心项，建议按优先级与用户确认推进：

1. **既定后续规划（`035–037`，见 [032 规格文档](specs/032-standards-and-coding-agent-core.md)）**：
   - **Stage 035（酒馆动态拼装与真 SSE 竞技场）**：清除 `[TAVERN_MODE]` 用户消息重复落库信封、`@Depth N` 接入真实消息数组插槽、桌面端消息编辑与多版本 Swipe、`ArenaService` 独立真 SSE 流与工具调用协同。
   - **Stage 036（RAG ANN 索引与创作工坊工业化）**：`KnowledgeVault` SQLite ANN 向量索引与代码 AST 分块、本地 ONNX 人像/主体抠图替换纯 4 邻域 BFS、时间轴实时 Scrub 预览与硬字幕烧录。
   - **Stage 037（真实上游实战矩阵与分发基建）**：覆盖真实 `new-api` / `one-api` / `grok2api` / 本地 ComfyUI 兼容性与异常容错套件；HTTP/HTTPS/SOCKS5 系统与手动代理支持。
2. **商业化工程 P0 缺口**：
   - **分发与更新**：Windows 安装包目前约 234 MB（便携版约 708 MB），缺代码签名（Windows SmartScreen 拦截）与自动增量更新；可拆分为轻量核心包 + 按需下载媒体工具链。
   - **可观测与自愈**：`apps/desktop/src/main.ts` 与渲染进程崩溃目前仅弹窗退出或被动断开，缺脱敏本地滚动日志、Core 意外退出自动拉起自愈与一键导出故障现场包；新用户缺 3 步首次配置引导（Onboarding）与面向普通用户的错误归因提示。
   - **Coding 生态补齐（对标主流商业 IDE）**：LSP 跨文件跳转与实时诊断（替代当前正则 `search_symbols`）、编辑器内联 AI Diff Accept/Reject、按需可选的真 ConPTY 终端插件。
   - **跨平台真机验证**：当前桌面链路与凭据（DPAPI）深度绑定 Windows x64，macOS 与 Linux 实机通路尚未验证。
3. **Stage 034 遗留的低优先级非阻塞项**：
   - 自定义暗色主题 preset（`data-term-mode="custom"` 且宿主机为浅色 OS 时）会回退 `:root` 浅色 `--cm-*` 语法变量；
   - 单个多行有效 JSON chunk 与单行脱敏行混排时 `ansiOutput` 保留按行拼接分支的边缘情况（纯文本 `output` 已完整脱敏）；
   - Linux/macOS `/bin/sh -c` 交互终端分支仅静态核对未实机验证；Stage `034` 后未重跑 `scripts/release-windows.ps1` 打包。

---

## 6. 开发、测试、构建与 AOCI 硬约束（避坑清单）

1. **环境变量与磁盘纪律（绝对不可写入 C 盘）**：
   - 构建与测试命令务必注入：`HLHAYA_PORTA_BUILD_ROOT=F:\dev\build\hlhaya_porta\active` 与 `HLHAYA_PORTA_TEST_ROOT=F:\dev\cache\hlhaya_porta\tests`。
   - 新阶段从当前 `main` 在 `F:\hlhaya_porta-worktrees\<分支名>` 新建 worktree 开发，严禁把未合入试验留在 `D:\AAA PROJECT\`；阶段完成用 `git merge --ff-only` 合入主线 `main`，严禁擅自 `git push`、`git reset`、`git stash` 或 `git add -A`。
2. **文件体积与四端致谢**：
   - 遵循「推荐 ≤ 500 行 / L2 软警戒 800 行（`-MaxFileLines 800`）/ 硬上限 1,000 行」，严禁纯透传包装文件；
   - 新增任何开源库或灵感借鉴，必须同步更新 `THIRD_PARTY_NOTICES.md`、`docs/ACKNOWLEDGMENTS.md`、`docs/reuse-registry.md` 与 `apps/web/src/theme/AcknowledgmentsModal.tsx`。
3. **测试与 Windows PowerShell 5.1 已知陷阱**：
   - PowerShell 5.1 不支持 `&&` / `||` 命令连接（请用 `;` + `$LASTEXITCODE` 或 `cmd /c "..."`）；切勿用 `Set-Content -Encoding UTF8` 生成工具 JSON（带 BOM），一律用 Node `fs.writeFileSync(..., 'utf8')`。
   - 运行 Electron E2E 须串行（`node --test --test-concurrency=1`）；驱动 CodeMirror 6 编辑区不可用 `.value =` 或同步 `execCommand('selectAll')` 后立刻 `paste`，必须先等 `.cm-content` 获焦再发送真实 `Ctrl+A` 与 `ClipboardEvent('paste')`（见 `apps/desktop/test/file-panel-driver.mjs`）。
   - 向 `window.porta` 新增或改名方法时，必须同步更新 `apps/desktop/test/electron-runner.mjs` 默认烟雾分支的方法键精确白名单。
   - 测试收尾必须核查 `tasklist /FI "IMAGENAME eq electron.exe"` 确认 **0** 残留进程。
4. **交付门禁与 AOCI 同步标准**：
   - 提交前须通过：`pnpm run typecheck`（且 Vite 0 条 `> 500 kB` 告警）、`pnpm dlx impeccable detect apps/web/src --json`（`[]`）、`repo-release-check.ps1 -Level L2 -MaxFileLines 800 -FailOnFail`（`PASS=9, WARN=0, FAIL=0`）、全仓 `pnpm test`（全绿）；
   - 须通过独立只读对抗式代码审查（≤ 3 轮收敛至 `BLOCKING FINDINGS: NONE`）；
   - Commit 采用 `英文类型，模块，中文描述`（禁 emoji 与 AI 署名），先更新 `docs/handoff.md` 与 `docs/verification.md` 合入 `main` 后，再在 `D:\AAA PROJECT\hlhaya_porta` 经 Node 调用 `E:\dev\tools\aoci-code\0.2.0-rc2\aoci.exe mcp --repo "D:\AAA PROJECT\hlhaya_porta"` 完成单次 AOCI 对齐（`aoci.exe verify` 与 `check` 零漂移）并单独提交 `chore，aoci，...` 索引提交。
