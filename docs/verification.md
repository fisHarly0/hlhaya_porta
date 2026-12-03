# 验证记录（Verification Log）

## 004 · 共享文件工作区与正式 Windows 窗口

主仓从 `d8eb42d` 快进至 `b90f70c`。独立索引提交 `99d92e3` 仅改 `aoci.code.txt` 和 `.aoci/baseline.json`。项目绑定工具确认 152/152 项，`verify`、`check` 退出 0，最终 Guide 的 `stage=aligned`、`executable_targets=0`。相关 JSON 留在 `F:\dev\cache\hlhaya_porta\004-authoring\final-*.json`。

在 `feat/phase1-shared-workspace-files` 上，从正式窗口打开 F 盘临时 TypeScript Git 仓。测试使用真实 SQLite、两棵工作树、Windows Electron、Git 和本机锁定的 TypeScript，模型上游为回环夹具。来自最后一次根测试的工作区 ID 为 `34fa3b4c026dbce319f55ab123cd284c5d1b56f7b7f5dce2904212b907774d3d` 和 `205be289a36deec5281b19c2a04ace3f68a1e97bafd8a52b66065bbc7e8c7333`。

| 正式入口与操作 | 实测结果 |
| --- | --- |
| 从聊天路径和 Git 提交打开 `src/relay.ts` | 两处复用同一工作区页签；第二棵工作树同名文件有独立草稿。延迟返回旧目录时新树未串入旧项。目录 135 项分批加载，无重项。 |
| 阅读、选区与发送 | SHA 覆盖 BOM、CRLF 和最后一行。混合换行只读，超限、二进制、坏编码分别报告原因。选取第 3–4 行后，上游收到 `const headers: Record<string, string> = {};` 和 `return headers;` 的原缩进及中间 CRLF，附工作区 ID、路径、行号和版本。文件上下两侧哨兵均未发送。改盘或换根后旧引用未发起模型请求。 |
| 手改与审批相撞 | 两侧显示草稿、磁盘和提案。先手改，旧审批返回 `PREIMAGE_CONFLICT`；重新生成并批准只落盘一次。先批准时旧草稿保留，Ctrl+S 无法覆盖新版。同操作并发重发只得到一个变更 ID。 |
| Git 审阅、撤回与恢复 | 未提交 hunk 在第 3 行加入 `Authorization: auth`，与实际 `git diff` 对照。面板区分人工、模型、存档来源；从台账可回到原模型消息。撤回新建文件后路径返回 `FILE_NOT_FOUND`。外部改动使旧撤回与恢复预览失效。显式恢复记录来源提交 `f0bb4a0d7b2caa957c42ca131e0b9d2f638cba4f`，相邻文件及其暂存状态保持。 |
| 批准登记的 TypeScript 检查 | 修正后真实退出 0；注入类型错误后退出 2，页面点击 `src/relay.ts(4,3)` 的 `TS2322` 回到正确行。 |

`src/relay.ts` 原始 SHA-256 为 `4f854e2a083fa25be12d30a60b586a78f9d68c13f37c4c908b4fe168539e4537`，手改后为 `2c26a95e5afbc9397ca6a37ac5a5cce83662c391a2e216eb46f71504a8c7e80f`，审批后为 `73acd6dd871ad1b5d0eaa9484e66e53378e896462b3edccd7570ea8aba1e323f`。能力总线另测创建中断后的临时硬链接恢复、128 KiB 临界值、外部 Git 过滤器限制及 Windows CRLF 干净文件。Core HTTP 另测同路径更换根目录不继承旧会话授权、回执前中断的后像认领，以及旧选区的幂等重发。

根 `pnpm run build`、`pnpm run typecheck`、`pnpm run test` 均退出 0。18 个测试文件共 54/54，含 003 的 41 例和 004 新增的 13 例。按包分别为 contracts 1、relay 14、capability-bus 12、core 16、desktop 6、web 5。L2 为 9 PASS、0 WARN、0 FAIL。源码扫描涵盖 147 个 TS、JS、CSS 与 PowerShell 文件，最长 474 行。本次四组桌面进程共登记 20 个 PID，退出检查全部通过。004 文件场景的五个 PID 为 50776、7428、1080、49268、13560。

完整输出在 `F:\dev\cache\hlhaya_porta\004-{build,typecheck,test,L2}.log`。运行 `pnpm test` 可重建独立临时仓、执行正式页面操作并在结束时回收该夹具。

## 003 · Windows 正式六分区桌面

在应用与验收代码提交 `8e71e0e` 对应的内容上，从集成树根顺序运行 `pnpm run build`、`pnpm run typecheck`、`pnpm run test`，均退出 0。14 个测试文件共 41/41 例通过，失败、取消、跳过均为 0，覆盖原有 33 例和新增 8 例。L2 门禁 `repo-release-check.ps1 -Path . -Level L2 -FailOnFail` 为 PASS=9、WARN=0、FAIL=0。包级结果如下。

| 包 | 文件 | 用例 |
| --- | ---: | ---: |
| contracts | 1 | 1 |
| relay-gateway | 2 | 14 |
| capability-bus | 1 | 5 |
| core | 4 | 13 |
| desktop | 4 | 5 |
| web | 2 | 3 |

原始输出在 `F:\dev\cache\hlhaya_porta\003-build.log`、`003-typecheck.log`、`003-test.log`、`003-L2.log`。最终回归按三次启动分别核对已退出的 PID 为 `33612/44464/28096/38980/31092`、`1348/30136/50136/48904/39572`、`49268/47272/44596/11144/20896`，测试库目录剩余 0 项。裸 Node 回归同时验证 health 200、创建会话 201、重启恢复 interrupted。

在独立集成树从 `b8faeb9` 建任务单再合入 `1543841`，两条源分支从 `d8eb42d` 起的文件交集为零。Node 24.22.1、Electron 45.6.0、pnpm 11.21.0。根 workspace 的 `apps/*` 已包含两个应用。根锁文件覆盖全部六个应用与包，Vite 输出及缓存按工作树名称隔离。本轮 npm 官方 bulk advisories 对合并后锁文件 135 个精确包版本返回空对象。Web 原用 Vite 6.3.5 命中公告，采用 6.4.6（MIT），两端共用 TypeScript 5.9.3；新增桌面 SSE 消费沿用已有的 eventsource-parser 3.0.6（MIT）。

| 正式入口 | 操作与可重复证据 |
| --- | --- |
| 中转路由 | 启动实际 Electron 应用入口，点击录入随机密钥。密码框清空，重启时撤去输入密钥，两个独立进程向本机模拟上游的 Bearer 均匹配。查凭据库文件与 BLOB 均无该明文。渲染层只暴露白名单业务方法，未登记引用被拒绝。 |
| 新会话与授权 | 原生 Windows 文件夹选择框确认此前未登记的 F 盘仓。操作按本次 Electron 的 PID、窗口句柄定位。取消第二次选择保留原目录，直接绑定未授权目录被拒。首次创建返回摘要，再读取含空消息列表的详情。旧的 live 模式和令牌配置在桌面启动时清除。 |
| 对话与 Fork | 第一段文本显示后，测试主动截断主进程到 Core 的实际订阅。页面重新连接，随后刷新页面、额外订阅并重复退订。Run 继续，开头和结尾文本各出现一次。点击已提交消息分叉，核对源会话 ID 与源消息 ID。 |
| 持久队列 | 一次活动 Run 同时排普通消息与 Send Now。模拟上游的第二步看到 Send Now 与对应工具结果，普通队列在成功后另起 Run。另一轮点停止后两个未消费项均 held，删除一项、新发一轮、手动恢复另一项，核对 12 次上游 POST 的精确顺序。 |
| 两类审批 | 文件提案经界面批准后核对磁盘字节。另一次在审批前外部修改文件，旧提案返回 PREIMAGE_CONFLICT 并保留外部改动。通过界面批准登记命令，再按同审批 ID 重发，工作区计数文件只追加一次。 |
| Git 存档树 | 临时仓 52 个真实提交。点击“加载更多存档”，观察实际请求携带上一页游标。详情请求故意失败一次，错误状态有重试入口且文件列表为空；重试成功。对照 Git 夹具的第 1 行上下文、第 2 行 `-MARKER_50` 和 `+MARKER_51`，检查双侧行号。二进制文件显示对应状态。能力总线另测根提交、第一父、重命名、受限路径与超限。 |
| 生命周期 | 销毁窗口时观测到其实际 SSE 关闭。通过托盘退出，按测试记录的 Electron、renderer、Core 等 PID 校验均已退出。测试将 PID 打印到根 test 日志。 |

原 002 桌面用例已迁移到正式六分区页面，同时保留双启动、DPAPI、权限隔离及宿主退出断言。故障注入夹具截断一条 SSE、使一次 Git 详情读取失败；业务响应、Git 提交、SQLite、DPAPI 和磁盘副作用均使用实际实现。全部模型调用指向回环模拟站。

独立复核发现的四个问题已回到代码。业务 POST 在不确定状态沿用首次 ID 与参数，HTTP 回执丢失重试会恢复原 Run/队列项；IPC 只在 Core 确认或断开后结束授权等待；每订阅用 ACK 限制待处理帧与字节，密集文本帧合并读取详情；Windows 文件系统确认大小写别名后才复用授权，大小写折叠本身不授予权限。

## 002 C 与 001/002 全量回归 · 2026-12-03

Windows x64，裸 Node 24.22.1、SQLite 3.53.4、pnpm 11.21.0。工作树根 `pnpm run typecheck`、`pnpm test` 均退出 0，两条命令均先执行显式五包 `pnpm run build`。统计只计入 `*.test.mjs`，辅助夹具单列在各包 test 目录中。

| 包 | 测试文件 | 通过用例 |
| --- | ---: | ---: |
| contracts | 1 | 1 |
| relay-gateway | 2 | 14 |
| capability-bus | 1 | 4 |
| core | 4 | 13 |
| desktop | 1 | 1 |
| 合计 | 9 | 33 |

全部 33 例通过，失败、取消、跳过均为 0。再次裸跑编译产物，`/health` 返回 200，带令牌创建会话返回 201，杀进程再启动后原 Run 为 `interrupted`，旧令牌返回 403。L2 只读检查为 PASS=9、WARN=0、FAIL=0。工程源码最长为 `packages/core/src/store.ts`，337 行。保留的终端输出位于 `F:\dev\cache\hlhaya_porta\002-typecheck.log` 和 `F:\dev\cache\hlhaya_porta\002-tests.log`。

**桌面真实入口。** 同一个 F 盘临时数据目录先后启动两个独立的 Windows Electron 45.6.0 进程，每次均创建实际 BrowserWindow、托盘及 Core 子进程。通过宿主页面按钮保存随机测试凭据和创建会话，随后通过窄桥发起回合。凭据保存后密码框已清空，关闭窗口后仍可通过托盘保留的窗口工作。第二次启动没有传入测试凭据，本机 Mock 上游仍收到正确的 Bearer 鉴权，两次请求命中 2/2，两个 Run 均完成。检查 SQLite BLOB 和库文件均找不到测试明文，渲染页访问不到 `require`，仅暴露 6 个允许的方法，未授权引用被拒绝。关闭宿主后可再次打开同一文件库，临时 profile 和 SQLite 夹具均已清理。

**依赖复核。** 保持 pnpm 锁文件和安装脚本禁用。以锁定的公开包名及精确版本查询 npm 官方 bulk advisories，本次 18 个版本返回空集。下表同时包含传递依赖。

| 许可证 | 包与精确版本 |
| --- | --- |
| MIT | zod 4.6.7、eventsource-parser 3.0.6、electron 45.5.0、@electron/get 5.1.0、@electron-internal/extract-zip 1.0.11、@types/node 24.10.1 / 24.19.2、undici-types 7.16.0 / 7.24.6、undici 7.30.2、env-paths 3.0.0、debug 4.4.3、ms 2.1.3、progress 2.0.3 |
| Apache-2.0 | typescript 5.9.3、sumchecker 3.0.1 |
| ISC | semver 7.8.6 |
| BlueOak-1.0.0 | graceful-fs 4.2.12 |

Electron npm 开发包 45.5.0 提供编译期类型，保留 pnpm 依赖发布时间门槛。实际运行使用 45.6.0 Windows x64 官方发行包，脚本校验 158317007 字节归档的 SHA-256 `db3d574a51ccedc5b113002b364a9f5d89def2764dc42f9c3bbcf4fb49759ce9`。缓存与可执行文件均在 F 盘。一次性排版工具 Prettier 3.6.2（MIT）不属于项目依赖。[Electron 45.6.0 与校验清单](https://github.com/electron/electron/releases/tag/v45.6.0)

**验收边界。** 所有上游走本机 HTTP 模拟渠道。实际收费渠道、完整六分区桌面联调和可分发的签名安装包尚待专项验收。

## 002 B · 队列、审批与多步调用

工作树四包按依赖顺序 build 成功，Core 单独 typecheck 成功。Core 4 个测试文件 13/13 通过，含原 001 文件库、裸 Node、鉴权回归。真实 HTTP 验证两次并发批准同一文件提案只应用一次，Send Now 出现在第二次上游请求、普通队列在 Run 完成后才创建另一 Run；停止和中途失败后全部排队项挂起，新输入先执行，手动恢复和删除生效。真实文件库重开后待审批记录失效、队列全部挂起。真实 Git 临时仓历史及详情经鉴权 API 返回，批准的 Node 版本命令结果以匹配的工具 ID 回传；拒绝直接终止回合。模型首次未收到 deferred Schema，搜索后才收到。实际收费服务未调用。

## 002 A · 工作区能力总线

在 F 盘临时工作区运行 `pnpm --filter @hlhaya-porta/capability-bus build`、`typecheck`、`test`。1 个测试文件 4/4 通过，实际覆盖哈希冲突、写前快照、CRLF、联接拒绝、批准的 Node 版本检查、配置篡改拒绝、技能延迟发现，以及真实 Git 空仓/两次提交/分页/失效游标与详情。无新增第三方依赖。参考自有 MIT workbench 的逐段定位、预览与复核方式，命令行固定到宿主登记的 profile。

## 001 Batch B · 2026-12-03

- 工作树基点 `main@d8eb42d`，网关独立提交 `44d65f1`。三包 root `pnpm typecheck`、`pnpm test`（均先显式 build）退出 0。contracts 1/1、relay-gateway 2 文件 14/14、core 3 文件 7/7。所有业务源码单文件均小于 350 行。
- 裸 `D:\node.js\node.exe` 从 `F:\dev\build\hlhaya_porta\feat-phase1-relay-core\packages\core\dist\cli.js` 启动，临时 cwd 在 F 盘，移除 NODE_OPTIONS / NODE_PATH。实测 health 200、鉴权创建 201、旧 token 重启后 403。Windows 实测握手文件关闭权限继承，唯一授权 SID 为当前用户；正常停机文件已清理。
- 真实文件库 SQLite 3.53.4 开启 WAL。第二连接持有写锁时短写等待成功，超过 busy_timeout 后事务不落半成品，释放锁可继续写。第二 Daemon 无法对活跃库执行启动恢复。覆盖压缩记录、waiting_approval 和 running 的恢复。杀掉测试子进程再重启后 Run 为 interrupted，部分消息可读、活动位清空、在途尝试记为计费未知，重发没有增加上游请求。
- HTTP 集成覆盖精确 Origin / Host、OPTIONS、查询令牌拒绝、同键同内容/异内容、忙会话、断订阅继续、显式取消、快照/Fork 父子隔离及数据库中的逐尝试用量。非法 Host 由 node:http 发送（Node fetch 会自行生成 Host）。独立浏览器体验审查及真实收费上游待后续联调。

## 001 Batch A · 2026-12-03

从 `d8eb42d` 开分支。Windows x64 / Node 24.22.1 / pnpm 11.21.0。根 `pnpm run typecheck`、`pnpm test` 显式构建并检查 contracts、relay-gateway。contracts 1 文件 1 例，网关 2 文件 14 例，均通过。网关测试使用两个本地 HTTP 渠道，断言实际请求数、工具回传的 ID、每次尝试的遥测及断流顺序。真实收费渠道未联调。

依赖取自 npm 官方 registry。安装前以公开包名与版本查询官方 bulk advisories，原候选 Zod 4.1.13 命中 GHSA-mrhx-c7xc-m3w5，改用 4.6.7 后五个锁定版本返回空集。`pnpm install --ignore-scripts`。运行时 zod 4.6.7、eventsource-parser 3.0.6（均 MIT，无传递依赖）。开发依赖 TypeScript 5.9.3（Apache-2.0）、@types/node 24.10.1 和传递依赖 undici-types 7.16.0（均 MIT）。一次性排版工具 Prettier 3.6.2（MIT）仅在 F 盘缓存使用。使用原生 fetch 和 SSE 解析器以保留原始工具参数分片，应用层只有网关执行重试。

本文件记录每个可验收版本的真实入口验证、环境、命令、结果与未验证项；严禁把“未执行”写成“已通过”。

## 临时开工安全检查记录（2026-12-03）

按 `D:\AAA PROJECT\real-vibecoding-harries\操作手册\临时开工安全检查-20261022.md` 执行静态核查：

- **检查对象**：`D:\AAA PROJECT\hlhaya_porta`（自有新建仓，分支 `main`，HEAD `525381f`，tag `v0.1.0`，工作树干净，当前无 `pnpm-lock.yaml`，无运行进程）。
- **实际运行时路径与版本**：
  - `node.exe`：`D:\node.js\node.exe`（`v24.22.1`）
  - `pnpm.ps1`：`C:\Users\Harly\AppData\Roaming\npm\pnpm.ps1`（`11.21.0`）
  - `git.exe`：`C:\Program Files\Git\cmd\git.exe`（`2.49.0.windows.1`）
  - `aoci.exe`：`E:\dev\tools\aoci-code\0.2.0-rc2\aoci.exe`（`0.2.0-rc2`）
- **依赖与脚本静态检查**：当前仓库仅含 `package.json`、`pnpm-workspace.yaml`、`packages/contracts/` 纯类型定义与文档，尚未引入任何第三方依赖，无安装钩子或自动启动脚本。
- **实际暴露**：当前无运行服务、无真实密钥、无禁用 TLS 验证配置；设计边界限定 Core Daemon 仅监听 `127.0.0.1`。
- **开工判定**：静态文档与契约工作可继续；进入 Phase 1 首次 `pnpm install` 及后续引入 Electron 桌面二进制前，需针对实际引入的依赖清单与锁文件复核最新官方安全公告（未发现迹象不等于证明绝对安全）。
- **未覆盖 / 待复核项**：尚未执行依赖安装与 Electron 引入，Node / npm / Electron 运行时安全公告及真实 TLS 链路校验证据将在 Phase 1 首次装依赖与联调时补录。

## v0.1.0（2026-12-03 · 仓库初始化与接单标准化基线）

- **环境**：Windows · `D:\node.js\node.exe` (`v24.22.1`) · `pnpm 11.21.0` · `Git 2.49.0.windows.1` · `AOCI 0.2.0-rc2`
- **已验证**：
  - `preflight.ps1 -Path "D:\AAA PROJECT\hlhaya_porta"`：确认 Git 根、`main` 分支、清单入口与 AOCI 基线（29 文件）。
  - `aoci init --locale zh-CN --scope-profile production` 与 `aoci scan`：生成 `.aoci/`、`aoci.txt`、`aoci.meta.txt`、`aoci.code.txt`、`.gitattributes` 并建立 29 文件基线。
  - `repo-release-check.ps1 -Path "D:\AAA PROJECT\hlhaya_porta" -Level L2 -FailOnFail`：通过（`PASS=9, WARN=0, FAIL=0`）。
- **未验证 / 待完成**：
  - AOCI 语义索引条目（初始基线 29 文件；随后续契约升级，当前 `aoci status` 为 `authoring_required`：`missing 34 / stale 12 / unbaselined 8`）：按台账纪律不中途 `--force` 重扫洗白，待 Phase 1 首批核心代码落稳后统一写入对齐。
  - `pnpm typecheck`、`pnpm test`、`pnpm build` 与裸 `node.exe` 产物启动：当前已完成契约源码语法检查（`D:\node.js\node.exe --check` 全部通过），完整编译与单测将在 `001` 任务单（Batch A 网关 / Batch B Core）验收时补齐真实命令输出。
  - 真实中转站联调与桌面端实机启动：待 Phase 1 工程实现与 `apps/web` / `apps/desktop` 落地后实测。
