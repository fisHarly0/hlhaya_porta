# 工程交接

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
