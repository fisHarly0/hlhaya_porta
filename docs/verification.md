# 验证记录（Verification Log）

## 2026-12-20 · `3.2.0` 桌面端正式封版（047：视觉精修、双源更新、广场流式、Hex Hive 与插件标准）

基线由 `main@424d7b0` 经 `feat/047-v32-desktop-polish` 四阶段合入 `main@cbbce5b` 并同步 `VERSION` / 9 个 `package.json`（`3.2.0` Build 2）。

| 入口与操作 | 预期 | 实际验证 |
| --- | --- | --- |
| 全仓类型检查与构建（`pnpm run typecheck`） | 8 个核心包与桌面/Web 严格模式编译零报错，Vite 分块无超限告警 | **8/8 PASS**，零 TS 报错 |
| 核心/前端/脚本单测 | Hex Hive（防从众独立推演、分工任务板、取消/关闭无 SQLite 竞态）、双源更新器（主备切换、重定向拦截、SHA-256 失配删 `.part`）、官方广场流式与版本门禁全绿 | `packages/core/test/hive.test.mjs` **2/2 PASS**；`apps/web/test/*.test.mjs` **41/41 PASS**；`scripts/acceptance.test.mjs` + `scripts/version.test.mjs` **5/5 PASS** |
| 桌面宿主与真实 Electron 窗口验收 | 严守 `window.porta` 键白名单、DPAPI/重启鉴权、`ChatHeaderBar` 运行状态无障碍可见性及 CLI 切换回归 | `updater.test.mjs` + `plaza.test.mjs` + `personal.test.mjs` + 真实 Electron `desktop.test.mjs` **20/20 PASS**；`phase3-cli-switch.test.mjs` **PASS**（已修复重定向 `USERPROFILE` 下 `app.getPath('downloads')` 回退 `userData/downloads`） |
| L2 发布门禁（`repo-release-check.ps1 -Level L2 -MaxFileLines 800 -FailOnFail`） | 零硬编码凭据误报、零单文件超 800 行（已将 `HexHiveWorkspace.tsx` 拆出 `HiveCouncilPane.tsx` 与 `HiveTaskboardPane.tsx`） | **PASS=9, WARN=0, FAIL=0** |
| Windows x64 离线安装器与 GitHub Release `v3.2.0` | 构建 `hlhaya-porta-3.2.0-setup-x64.exe` 与 `portable/Porta.exe`，核验 7 尺寸 ICO 与逐文件哈希并校验远端 `releases/latest` | `hlhaya-porta-3.2.0-setup-x64.exe`（`234,039,012` 字节，SHA-256 `fb8c42659272cce332451c87f71aa993c518a54349ffb585d79c245d1688d853`）、`portable/Porta.exe`（SHA-256 `0eb563af4519db73238111aa1f734e99d693dc26b70db9d4266f5c76bbbe470f`）、`1,835` 载荷逐文件校验及 7 尺寸 ICO 全绿；`GET https://api.github.com/repos/fisHarly0/hlhaya_porta/releases/latest` 返回 HTTP 200 `tag_name=v3.2.0` |
| AOCI 仓库认知索引对齐 | `aoci.exe verify --repo "D:\AAA PROJECT\hlhaya_porta" --json` 对全部新增/变更条目通过 FRAS v2 校验与 E-Scale 检查 | 将在本次文档收口后通过 `aoci.exe` 正式维护流水线执行并复验 `governance_aligned=true` |

- 未验证项：Windows 商业代码签名（`NotSigned`）；线上 `api.hlhaya.cn` 生产二进制尚未部署 `GET /api/v1/porta/desktop/latest`（当前桌面更新器走 GitHub Releases 兜底、官网走同源静态清单 + GitHub Releases 兜底）；真机安装覆盖既有 3.1.0 用户目录未在本轮重复执行。

## 2026-12-16 · 桌面 `apps/web` 官方模型广场（`window.porta.plaza`）界面接线

基线为 `main@6492a72`，仅在 `apps/web` 内新增 `src/plaza-view-model.ts`、`src/PlazaPanel.tsx`、`test/plaza-panel.test.mjs`，更新 `src/PersonalPanel.tsx` 与 `src/personal.css`，未改动主进程宿主、协议契约或存储层。

| 入口与操作 | 预期 | 实际验证 |
| --- | --- | --- |
| `PersonalPanel` →「模型广场」标签与生产上线门禁（`PLAZA_LOGIN_ENABLED = false`） | 严格遵循 `docs/specs/046-plaza.md` 第 37 条：真实站点验收前保持登录入口关闭、保留既有个人密钥与本机模式；切开 `loginEnabled` 后完整呈现浏览器登录、分组浏览/同名跨组对比、显式确认计费组、换组清空上下文、刷新失败清空旧目录、提问失败保留草稿与未确认撤销告警 | `apps/web` 执行 `npm run typecheck` 零报错；`npm run build`（`vite build` 4.55s，零 `> 500 kB` 分块告警，`index` 365.33 kB）；`npm test` 全部 **39/39** 通过（含新增 `test/plaza-panel.test.mjs` 覆盖 `CNY`/`USD`/未知币种、`0x` 零用户倍率保留、`fixed_sale_rate` 优先、分组搜索/跨组对比及门禁锁定/解锁 SSR 渲染）；`git diff --check` 通过 |

- 未验证项：Electron 实窗交互点击、真实 `api.hlhaya.cn` 生产浏览器回跳、测试账号扣费、跨组账单核对与真实远端撤销（待生产部署与用户确认开启 `PLAZA_LOGIN_ENABLED` 后联调）。
- 回退方式：纯 `apps/web` 视图与测试新增，移除 `PlazaPanel.tsx`、`plaza-view-model.ts`、`plaza-panel.test.mjs` 并恢复 `PersonalPanel.tsx` / `personal.css` 即可无损退回 `6492a72`。

## 2026-12-15 · 官方站点联调

| 入口和操作 | 预期 | 验证 |
| --- | --- | --- |
| 宿主登录、刷新目录、切组发消息、撤销 | 主窗口看不到凭证，跨组上下文清空，授权失效停止发送 | 桌面授权与个人接口 11 项通过，含回环回调 |
| 站点返回 CNY、USD、缺失币种或固定售价 | 只在官方广场显示明确的人民币余额，保留固定售价，缺失数据不会被当成零 | 主进程和本地 Go 样例测试通过 |
| 桌面网关与历史、用量及隔离回归 | 失败重试、统计和客户隔离不退化 | 初次临时目录 realpath 受限，随后并发时 429 场景触发 150 毫秒超时。相同断言串行运行 52 项通过，包含上述 11 项 |
| 从界面打开官方广场并真实发送 | 选中分组的站点账单与余额可核对 | 界面待接线，生产登录、调用和扣费尚未验收 |

## 2026-12-15 · 桌面审计及模型广场

| 入口与操作 | 预期 | 实际验证 |
| --- | --- | --- |
| 记忆装入 16000 字符窗口，插入长文本、转义与表情 | 不截断 JSON 或留下残缺指令 | memory-window 两例先失败，修复后通过 |
| 网关流式接收多个候选、重复缓存用量、错误计数和终止后的迟到片段 | 只提交主要候选，用量保持已确认值 | stream-accounting 五例先失败，修复后通过 |
| 调用主窗口 plaza，打开一次性回环流程，用同名模型换组，再撤销授权 | 只接受准确回调和已授权组合，切组不带旧消息，退出后迟到回复失效 | plaza.test.mjs 六例通过，真实本机回环配模拟浏览器、网络和 preload 环境。保留既有 remoteBridgeSaveToken 写入接口 |
| 站点联调示例 | 验证登录范围、单次兑换、撤销、分组变更及余额为零 | integrations/hlhaya 下使用本机 Go 标准库执行 go test -v . 与 go vet .，两组用例通过。无真实账号、密钥和付费调用 |

另做跨语言本机联调。把相同的 grants.go、porta.go 装入标准库 httptest，用临时进程管道分别接入编译后的桌面 PlazaSession 与 Android Plaza.Login、Spaces、Relay。浏览器同意由虚构站点代替，桌面回调走真实随机回环端口。两端均取得同一组的模型，分别触发一次模拟调用，越权组未调度，撤销后旧令牌返回 401。验证覆盖客户端与 Go 适配器序列化契约，未涉及生产身份、域名或扣费。

桌面基线 4afe8d5，保留原有未提交改动。TypeScript 编译 contracts、core、relay-gateway 和 desktop。包含以上 Node 用例在内，17 个测试文件共 52 项通过，覆盖个人授权、历史、预算和模型网关。初次沙箱隔离目录访问失败，指定本轮临时目录并在获准环境重跑完成。页面导航、Electron 实窗、真实站点登录、官方分组账单及生产撤销尚未联合验收。未做外部独立审查。

保持入口关闭即可继续沿用个人密钥模式。若撤回宿主改动，同时移除 plaza 方法、白名单与对应测试引用，重新构建 contracts 和 desktop。记忆与流式修复可独立保留。上线前按[广场接入](specs/046-plaza.md)用测试账号完成权限和结算复验。

## 2026-12-14 · 长对话检索

- 在对话侧栏搜索「海风铃」。目标是命中完整词，排除只含「海风吹来，风铃很响」的消息。空格分词仍可同时匹配两个片段。输入中英文双引号包围的短语时按脱敏原文查找，可含标点和表情。短语查询绕过分词，超大资料库的延迟尚未测量。
- 基线 4afe8d5 下，新增 packages/core/test/history-lookup.test.mjs 的三组反例均失败。重新编译后在内存 SQLite 运行，连续词、引号原文及过期消息三组通过。另测提交状态、所属会话与删除状态变化，旧索引不得返回无效消息。两仓基础回归通过。未实测 Electron 输入和点击定位。
- 回退可撤销检索及对应界面改动，未改变表结构。未发布或做独立复审。

## 2026-12-14 · 贡献验收与界面交接

- 入口为 CONTRIBUTING.md 和 docs/frontend-handoff.md。对照三份 Issue 表单及 PR 模板，解析 YAML 并检查选项、必填字段、工作流只读权限、脚本路径和新增文档链接。
- 在根目录运行 `node --test scripts/acceptance.test.mjs`。三组通过，覆盖分层、隐私文件、空描述与正常对照。再用本地模拟 PR 事件执行 `node scripts/acceptance.mjs`，完整描述通过，未填写模板、缺失验证标题和空正文均被拒绝。
- 桌面离线账号协议与连接存储测试通过。当前 19 份源码超过 500 行，均低于 800 行。此次未改界面逻辑，未重新构建应用。
- 仅作者自查。远端工作流、分支保护、私密报告渠道和独立复审均未验证。公开接收贡献前按风险完成复核。撤回时保留应用代码及历史，撤销对应治理提交并按实际源码重新验证索引。

## 2026-12-14 · 3.2.0-rc1 个人记录

本地 Windows，真实 Electron 45.6.0 窗口及隔离配置。官方模型、余额、聊天均由测试服务模拟。未向线上发送任何密钥、消息或付费请求。

| 入口与操作 | 期望与实测 |
| --- | --- |
| 主窗口侧栏 → 个人记录 | 本机 31 格。选择 hlhaya，填入虚构密钥，授权后 90 格，钱包 18.50 USD，461,644 tokens。已截图 |
| 选择官方模型，发送，退出授权 | 只携带官方空间的消息，返回模拟回复。退出后无旧正文、输入框密钥或本地存储密钥 |
| 迟到响应、刷新失败、额度与过期 | 5 组主进程测试通过。A 的迟到请求不能恢复授权，B 不接收旧消息，拒绝回退到自定义地址。缺失与零值、订阅不限、密钥额度和实际费用分开处理 |
| 构建与回归 | 合约、桌面与 Web 类型检查及 Vite 打包通过。Web 38 项通过，包含原工作区连接存储测试。首次 Electron 冷启动触发原有超时，保持断言和时限重跑，6 项全部通过，两次应用进程正常退出 |
| 授权码离线样例 | 三端协议检查通过，未与真实站点联调 |

Windows 预览 ZIP 的 1,137 个文件逐一核对哈希值，打包程序在独立资料目录内启动 Core 并正常退出。Electron 实窗测试与预览包的前端入口哈希一致，成品在隐藏窗口模式下只检查进程、配置与 Core 就绪状态。没有安装到日常使用目录。

受测版本保留工作区原有五处未提交修改，未作生产发布或独立复审。原 043 测试结果不能作为本实现的测试结果。

## 2026-12-14 · 手机端移入独立移动仓

- 桌面基线仍为 `main@360804f`。移动仓路径为 `D:\AAA PROJECT\hlhaya_porta_mobile`，桌面源码没有 Android 导入或打包依赖。旧版 Web 连接修复保持原状。
- 本地检查移动仓由自身脚本独立构建，Android 14 模拟器覆盖安装、主题与侧栏操作成功，普通动画和系统禁用动画时各 67 项断言通过。Android 0.2.0 调试包 SHA-256 为 `0fda62e17adfff4a0544c23adc875433c9453d829081b98f13ff39cf4d174df3`。iOS 仅检查项目引用和共用文案及色值。细节见 [移动端验收](../../hlhaya_porta_mobile/docs/verification.md)。
- 本轮没有发布、真实 API 消费、个人手机操作、桌面重打包或独立复审。旧版 0.1.0 记录及 043 待修复项保留在下方。

## 2026-12-13 · 接手审计与手机端

- 基线 `main@360804f`。核对现有 3.1.0 Windows 安装器的大小与 SHA-256，符合下方历史记录。未重装，未重新跑全八包。主仓旧 Windows 和本次手机测试包各自独立。
- Web 左侧「切换连接通道 → 直连 Core Daemon」输入虚构值，再改地址、刷新。旧版在 `node --test apps/web/test/connection-storage.test.mjs` 恢复了旧令牌，修复后通过。Edge 159.0.4402.55、1250×775 实测旧值清理、令牌只在内存、换地址归零、刷新后重填。Node 24.22.3 隔离执行 Web 测试 38/38，`tsc -p apps/web/tsconfig.json --noEmit` 和 `vite build --configLoader runner` 通过。
- 043 的历史日志 `F:\dev\cache\hlhaya_porta\v3-043-sealed-test.log` 在桌面 40/43 中断。复用 active 构建，独立测试主目录串行执行桌面 rolling-log-and-restart、team、workbench 及 core 和 relay 的两个 station 测试文件，6/6 通过，约 201 秒。没有排除间歇失败。Core 测试只验了 Claude 侧配置，用内存凭据，尚无六端或真实账务验收。
- 043 复现使用内存 SQLite 与假凭据。saveConfig 写入带口令的虚构代理后，响应已遮蔽，但 hlhaya_station_meta.proxy_url 含原始口令。再用替身在 apply-cli 返回冲突，已申请一次 Key，凭据与渠道已写入，bound_key_id、last_synced_at 仍为空。两项都需要回归与修复，未操作真实账号。
- Android 在 `apps/android` 下。JDK 21.0.13.1、API 34、AAPT2 8.7.2、D8 9.4.24 与 apksig 8.7.2 离线构建。调试包 SHA-256 为 `0c1c8d22e40dd1cfb9ff3ff28f345b3e116647f5fb5c20c19624074831d4a99e`，v2/v3 签名通过。初次启动时模拟器系统出现无响应提示，恢复后复测 Android 14 x86_64、720×1600，冷启动 2801 ms。实测打开会话、中转站与电脑三个入口。独立自测包通过 29 个断言，模拟 POST 3 次，覆盖 HTTPS 限制、模型去重、余额与零额度、双轮消息、429 保留草稿、加密持久化和重开、换地址拒用旧密钥、清理及命令格式。
- 未覆盖真实手机、真实中转站、Telegram 私聊配对和审批回执。电脑页生成待用户确认的草稿，当前无应用内电脑会话同步。Windows 运行时发布前再核对 Node 24.24.0 安全修复与 Electron 回补情况。恢复时保留 043 原工作树，主仓只回退本轮 Web、Android 与文档差异。卸载手机测试包会清除本机记录。

## 3.1.0 发行封版 · Windows 离线安装器与净室实机验收

- **打包输出与完整哈希**（`F:\dev\build\hlhaya_porta\release-v3.1\hlhaya-porta-3.1.0-win-x64`，证据 `F:\dev\cache\hlhaya_porta\release-benchmarks\report-a710d3c8693347d5bbb56091253b3f42\verification.json`）：
  - `hlhaya-porta-3.1.0-setup-x64.exe`（234,083,566 字节，SHA-256 `1c258d5d8402146f677e414e21a2df800d67cee3ff109d60b016c2be91163feb`）；
  - `portable\Porta.exe`（便携目录总计 708,780,200 字节，覆盖 **1,830** 个逐文件哈希校验载荷、0 符号链接/硬链接，主程序 SHA-256 `04091a29640771cac951a52b7126fe8fd1c14f4f18f7ec361a5c43894174443d`，清单 `release-files.json` SHA-256 `4a5cc3404be6f4e826639c87f1231ce300732a154b1970a74fa62c0fe80c163d`）；
  - PE 图标尺寸校验 `[7, 7]` 完整匹配，未签名（`NotSigned`）；随包 `git version 2.56.1.windows.2` 与 `ffmpeg version n9.1-7-gb19b76de55-20261130`（非 GPL/nonfree，附 `sources\ffmpeg-source-b19b76de55.tar.gz`）实机离线建仓与合成 MP4/ffprobe 核验通过。
- **安装、冷启动与隔离核验**：
  - 非空目录拒绝（退出码 3）、重解析点联接拒绝（退出码 4）、重复覆盖安装拒绝（退出码 3）与静默卸载保护非自有文件/用户 `core.sqlite` 数据通过；
  - 三次全新隔离 Profile 冷启动首屏可操作时间分别为 **7.746s、8.108s、10.194s**，托盘常驻进程树中位内存工作集分别为 **587.5 MiB、575.1 MiB、580.0 MiB**，三次均经 `--quit` 单实例优雅退出且残留进程数为 `0`；
  - 三次实机运行 `porta.cmd`（`--help`/`status`/`doctor` 返回 `3.1.0`/`switch`/`mcp-serve` 返回 `porta@3.1.0`、3 项工具、零凭据回显），首轮端口作用域核验管理口 `61564` / 推理口 `61563` 跨端口 403/401 拒绝、目录响应 200 与诊断版本 `3.1.0` 零泄露通过。

## 042 · 本地富文档解析（PDF/DOCX/XLSX/PPTX/HTML/CSV/TSV）与受控 `web_fetch` 网页提取

最终八包根 `typecheck`、`test` 均退出 `0`。总计 **327/327** 通过（`contracts` 3、`relay-gateway` 40、`media-channels` 16、`capability-bus` 57、`core` 123、`desktop` 43、`web` 37、`cli` 8），失败、取消与跳过均为 `0`。Vite 构建转化 `301` 模块，无任何 `> 500 kB` 单块告警（`CodeMirrorEditor` `346.93 kB` / gzip `112.72 kB`，主 `index` `345.42 kB` / gzip `117.54 kB`，`react-runtime` `185.72 kB` / gzip `58.38 kB`）；`impeccable detect apps/web/src --json` 返回 `[]`，L2 门禁（`-MaxFileLines 800`）`PASS=9, WARN=0, FAIL=0`，独立只读代码审查（含将 `parse_document`/`web_fetch` 收敛进 `deferred` 按需加载集的二次复核）输出 `BLOCKING FINDINGS: NONE`，`electron.exe` 残留进程为 `0`。证据见 `F:\dev\cache\hlhaya_porta\v3-042-sealed-test.log`。

- `contracts`、`relay-gateway` 专项实证：`packages/contracts/test/error-catalog.test.mjs` 与 `packages/relay-gateway/test/web-fetch.test.mjs` 验证 `WEB_FETCH_*` / `DOCUMENT_*` / `ZIP_BOMB_REJECTED` 归因、私网/回环/单标签与 `https->http` 重定向降级阻断、最多 3 跳跳转截断、`gb18030` 解码与凭证脱敏、线性 `indexOf` HTML->Markdown 提取。
- `capability-bus` 专项实证：`packages/capability-bus/test/document-parser.test.mjs` 与 `extensions.test.mjs` 验证纯 TS DOCX/XLSX/PPTX/PDF/CSV/HTML 解析、ZIP-bomb 100x/路径穿越阻断、eager 工具预算保持 `<= 16`、`TOOL_NOT_LOADED` 未加载守卫、`search_capabilities` 按需加载与 Safe Mode 下对 `web_fetch` 隐藏并拦截（同时保留只读 `parse_document`）。
- `core` 与 `desktop` 专项实证：`packages/core/test/stage-042-doc-and-web-fetch.test.mjs` 实证知识库本地索引 DOCX/PDF、`/api/knowledge/import-url` 摘录持久落盘与抗 `sync()` 清理、聊天 `<= 8 MiB` Base64 富文档挂载、Agent 通过 `search_capabilities -> parse_document + web_fetch` 完成闭环且 `ArenaService` 隔离拦截 `web_fetch`；`apps/desktop` 核验 `175` 项 `window.porta` 键白名单与全部 `43/43` 实窗测试通过。

## 041 · 全仓自我审计问题修复、性能优化与安全交互加固

最终八包根 `typecheck`、`test` 均退出 `0`。总计 **324/324** 通过（`contracts` 3、`relay-gateway` 39、`media-channels` 16、`capability-bus` 56、`core` 122、`desktop` 43、`web` 37、`cli` 8），失败、取消与跳过均为 `0`。Vite 构建无任何 `> 500 kB` 单块告警（主 JS chunk `342.10 kB` / gzip `116.29 kB`，`CodeMirrorEditor` `346.93 kB` / gzip `112.72 kB`，`react-runtime` `185.72 kB` / gzip `58.38 kB`）；`impeccable detect apps/web/src --json` 返回 `[]`，L2 门禁（`-MaxFileLines 800`）`PASS=9, WARN=0, FAIL=0`，多轮独立只读对抗式代码审查收敛至 `BLOCKING FINDINGS: NONE`（审查与实测共同捕获并修复 `arena-service.ts` 缺失 `ModelRate` 导入、`usage-ledger.ts` 26x `json_extract` 性能回退改为流式 `stmt.iterate()`、`CommandPalette.tsx` 轻量 DOM 守卫及 `useArenaSession.ts` 工具徽标保留策略），`electron.exe` 残留进程为 `0`。证据见 `F:\dev\cache\hlhaya_porta\v3-041-sealed-test.log`。

- `core` 新增 `packages/core/test/stage-041-audit-fixes.test.mjs`（1 项测试）实证：流式 `stmt.iterate()` O(1) 堆内存聚合 3000 条记录精准计价且未定价本地模型零虚构美元费用，`ArenaService.subscribeGroup` 初始快照触发高水位销毁后自动销毁套接字且 `streams.size === 0` 零定时器泄漏；`v3-scale-benchmark.test.mjs` 实测 `FTS5=2.94ms`、`Canvas800=0.64ms`、`CacheHeatmap5200=27.02ms`、`Lorebook120=0.84ms`。
- `contracts`、`relay-gateway`、`desktop`、`web` 扩展回归实证：新增 13 类运行态错误码与 `UPSTREAM_HTTP_429/503/5xx/401` 精确归因、SOCKS5 IPv6 `ATYP=0x04` 与 HTTP `407` `PROXY_AUTH_FAILED`、`readRedactedLogTail` `.1` 轮转回溯与无 `sessionId` 支持包导出、`OnboardingModal`/`CommandPalette`/`PreviewEditorPane` 与 `e2e-035` 全量实窗 `43/43` 通过。

## 039 · 引用查找、工作区诊断、内联 AI Diff 审批与问题面板

最终八包根 `typecheck`、`test` 均退出 `0`。总计 **323/323** 通过（`contracts` 3、`relay-gateway` 39、`media-channels` 16、`capability-bus` 56、`core` 121、`desktop` 43、`web` 37、`cli` 8），失败、取消与跳过均为 `0`。Vite 构建无任何 `> 500 kB` 单块告警（主 JS chunk `325.89 kB` / gzip `109.64 kB`，懒加载 `InlineDiffReviewPane` `2.22 kB` / gzip `0.95 kB`）；`impeccable detect apps/web/src --json` 返回 `[]`，L2 门禁（`-MaxFileLines 800`）`PASS=9, WARN=0, FAIL=0`，2 轮独立只读对抗式代码审查收敛至 `BLOCKING FINDINGS: NONE`（首轮捕获并彻底修复 `Diagnostics` Safe Mode 持久化绕过、`buildSanitizedTscEnv` + `realpath` 沙盒、桌面 `slowRead` 75s 超时及 `decidePendingProposal` 落盘结算态轮询与工作区切换重置），`electron.exe` 残留进程为 `0`。证据见 `F:\dev\cache\hlhaya_porta\v3-039-sealed-test.log`。

- `capability-bus` 专项 `packages/capability-bus/test/workspace-diagnostics.test.mjs`（1 项测试）实证：`findWorkspaceReferences` 准确区分标识符前缀、跳过 `dist/` 并置顶声明行与验证截断；`collectWorkspaceDiagnostics` 精确定位损坏 JSON 行列；`parseTscDiagnosticsOutput` 拦截越界与 `node_modules/` 路径并脱敏报错文本。
- `core` 专项 `packages/core/test/ide-tools-and-diagnostics.test.mjs`（1 项测试）实证：`/api/workspaces/:wsId/findReferences` 与 `/api/workspaces/:wsId/diagnostics` 端点精确返回引用及错行诊断，主 Agent 回合完整调用 `find_references` 与 `workspace_diagnostics` 只读工具完成闭环。
- `web` 专项 `apps/web/test/inline-diff-and-problems.test.mjs`（1 项测试）实证：`summarizeInlineProposalDiff` 与 `summarizeDiagnosticsReport` 对增删行数、严重级别计数与按文件分组结果准确。
- 回归全绿：`desktop` 含 `desktop.test.mjs` 174 项 `window.porta` 键白名单核验及全量实窗回归 `43/43` 通过。

## 038 · 错误归因清单、脱敏支持包、三步引导与暗色自定义主题 `--cm-*` 修复

最终八包根 `typecheck`、`test` 均退出 `0`。总计 **320/320** 通过（`contracts` 3、`relay-gateway` 39、`media-channels` 16、`capability-bus` 55、`core` 120、`desktop` 43、`web` 36、`cli` 8），失败、取消与跳过均为 `0`。Vite 构建无任何 `> 500 kB` 单块告警（主 JS chunk `325.52 kB` / gzip `109.58 kB`，懒加载 `OnboardingModal` `4.10 kB` / gzip `2.05 kB`，`CodeMirrorEditor` `346.93 kB`）；`impeccable detect apps/web/src --json` 返回 `[]`，L2 门禁（`-MaxFileLines 800`）`PASS=9, WARN=0, FAIL=0`，2 轮独立只读对抗式代码审查收敛至 `BLOCKING FINDINGS: NONE`（首轮捕获并彻底修复 `pickJsonSaveTarget` `exporting` 先置锁定、`DiagnosticsPanel` 标题保留及 `sanitizeText`/`redactRecursive` 深层脱敏），`electron.exe` 残留进程为 `0`。证据见 `F:\dev\cache\hlhaya_porta\v3-038-sealed-test.log`。

- `contracts` 专项 `packages/contracts/test/error-catalog.test.mjs`（1 项测试）实证：25+ 类错误码（含 Electron IPC 包装串）精确归因，`UNKNOWN_ERROR` 兜底自动屏蔽 `sk-*`、URL 口令、独立 `Bearer` 及 `HLHAYA_PORTA_BOOT_TOKEN`。
- `desktop` 专项 `apps/desktop/test/support-bundle.test.mjs`（1 项测试）实证：`readRedactedLogTail` 缺失文件安全返回空、超限尾部截断与双重脱敏；`buildSupportBundlePayload` 对嵌套敏感键名及凭据全量脱敏且原子写入 `<= 2 MiB`。
- `web` 专项 `apps/web/test/onboarding-and-errors.test.mjs`（1 项测试）实证：`presentPortaError`/`formatPortaErrorMessage`、`computeOnboardingChecklist` 阶段统计与 `applyThemeToDocument` 对暗色/浅色自定义主题准确打标 `data-term-scheme`。
- 回归全绿：`desktop` 含 `desktop.test.mjs` 172 项 `window.porta` 键白名单核验、`phase3-diagnostics` 与 `e2e-035` 在内全部 `43/43` 用例通过。

## 037 · 代理传输、上游兼容与核心崩溃自愈

最终八包根 `typecheck`、`test` 均退出 `0`。总计 **317/317** 通过（`contracts` 2、`relay-gateway` 39、`media-channels` 16、`capability-bus` 55、`core` 120、`desktop` 42、`web` 35、`cli` 8），失败、取消与跳过均为 `0`。`impeccable detect apps/web/src --json` 返回 `[]`，L2 门禁（`-MaxFileLines 800`）全部通过，2 轮独立只读对抗式代码审查收敛至 `BLOCKING FINDINGS: NONE`（首轮捕获并修复 `Agent({ keepAlive: false })` 与 `socket.pause()`/`resume()`、`startCoreSupervisor` 启动期竞态及 `NO_PROXY` IPv4-mapped IPv6/端口回环旁路等问题），`electron.exe` 残留进程为 `0`。证据见 `F:\dev\cache\hlhaya_porta\v3-037-sealed-test.log`。

- `relay-gateway` 专项 `packages/relay-gateway/test/upstream-compat-matrix.test.mjs`（1 项测试）实证：真实 HTTP CONNECT 代理与 SOCKS5（含 `USER/PASS` 鉴权）隧道在 Node `http`/`https` 自定义代理下稳定直通，HTTP-200 载荷嵌入 `429 rate_limit`、`503 overloaded_error` 等异常帧触发 `RoutingGroup` 故障切换，`openai-chat` `delta.reasoning` 与前置空白 `<think>` 及 `finish_reason` EOF 正常落盘，`NO_PROXY` 与 `[::ffff:127.0.0.1]` 正确直连，日志与 `describeChannels()` 脱敏零明文凭据。
- `desktop` 专项 `apps/desktop/test/rolling-log-and-restart.test.mjs`（1 项测试）实证：`redactLogLine` 对 `Bearer` / `Basic` / `sk-*` / `AIza*` / `gh*_*` / `x-api-key` / URL 口令全量脱敏；`createRollingLogger` 执行 `2 MiB x 3` 滚动轮转；`CoreRestartBudget` 限制 60 秒内最多 3 次自愈重启；`startCoreSupervisor` 验证核心子进程异常退出自动拉起并在配额耗尽后上报不可逆故障。
- 回归全绿：`desktop` 含 `e2e-025`、`e2e-027`、`e2e-029`、`e2e-031`、`e2e-035` 在内全部 `42/42` 用例通过。

## 036 · RAG 大库 ANN LSH 索引与代码分块、FFmpeg 硬字幕烧录及 Studio Pro 增强

最终八包根 `typecheck`、`test` 均退出 `0`。总计 **315/315** 通过（`contracts` 2、`relay-gateway` 38、`media-channels` 16、`capability-bus` 55、`core` 120、`desktop` 41、`web` 35、`cli` 8），失败、取消与跳过均为 `0`。Vite 构建无任何 `> 500 kB` 单块告警（主 JS chunk `324.51 kB` / gzip `109.26 kB`，懒加载 `CodeMirrorEditor` `346.93 kB` / gzip `112.72 kB`）；`impeccable detect apps/web/src --json` 返回 `[]`，L2 门禁（`-MaxFileLines 800`）`PASS=9, WARN=0, FAIL=0`，2 轮独立只读对抗式代码审查收敛至 `BLOCKING FINDINGS: NONE`（首轮捕获并彻底修复 `ensureAnnBucketsBackfilled` 单行短路导致的局部增量同步漏建历史分块桶），`electron.exe` 残留进程为 `0`。证据见 `F:\dev\cache\hlhaya_porta\v3-036-sealed-test.log`。

- `core` 专项 `packages/core/test/knowledge-ann-and-hardsub.test.mjs`（1 项测试）实证：`chunkDocumentText` 对 TS 嵌套花括号与 Python 顶层 `def`/`class` 按顶层边界分块；`> 256` 分块仓激活 `indexStrategy: 'ann-lsh'` 精确召回目标簇，清空桶表后单文件增量同步触发 `NOT EXISTS` 全量懒回填；`<= 256` 小仓保留 `indexStrategy: 'exact'`；内置 FFmpeg 实测 `hard_burn_in` 输出含烧录亮像素差分（无 `mov_text` 软字幕流且同步保留 `srtText`）。
- `web` 专项 `apps/web/test/studio-036-matte-and-scrub.test.mjs`（1 项测试）实证：`smartEdgeMatteRgba` 在 24×24 合成画布精确抠除背景、对过渡边缘进行半透羽化去白边、受 Sobel 边缘护栏保护内部高光闭孔，且 `floodFillMatteRgba` 兼容保留；`pointerXToPlayheadSec` 与 `findActiveCaption` 边界换算准确。
- 回归全绿：`desktop` 含 `e2e-027` 与 `e2e-029` 与 `e2e-035` 在内全部 `41/41` 实窗用例通过。

## 035 · 酒馆动态拼装、桌面端消息编辑与 Swipe、真 SSE 竞技场

最终八包根 `typecheck`、`test` 均退出 `0`。总计 **313/313** 通过（`contracts` 2、`relay-gateway` 38、`media-channels` 16、`capability-bus` 55、`core` 119、`desktop` 41、`web` 34、`cli` 8），失败、取消与跳过均为 `0`。Vite 构建无任何 `> 500 kB` 单块告警（主 JS chunk `324.51 kB` / gzip `109.26 kB`，懒加载 `CodeMirrorEditor` `346.93 kB`）；`impeccable detect apps/web/src --json` 返回 `[]`，L2 门禁（`-MaxFileLines 800`）`PASS=9, WARN=0, FAIL=0`（最长修改文件 `arena-service.ts` 为 `753` 行），独立只读对抗式代码审查结论 `BLOCKING FINDINGS: NONE`，`electron.exe` 残留进程为 `0`。证据见 `F:\dev\cache\hlhaya_porta\v3-035-sealed-test.log`。

- `relay-gateway` 专项 `packages/relay-gateway/test/depth-injection-protocols.test.mjs`（1 项测试）实证：`applyDepthInjections` 不篡改原数组、正确钳制深度与末尾附加 `depth-inj-prefill`；`openai-chat`、`openai-responses`、`anthropic-messages` 与 `gemini-native` 四协议均在保留顶层 `system` 的同时将 `depth-inj-*` 保留在准确上下文槽位。
- `core` 专项 `packages/core/test/tavern-assembly-and-arena-sse.test.mjs`（1 项测试）实证：用户消息干净落盘无 `[TAVERN_MODE]` 污染而上游真实收到 `systemPrefix` 与 `@Depth 1 / @Depth 0`；消息编辑落盘并更新 FTS5 索引；`swipe(regenerate -> prev -> next)` 保持多版本切换；`ArenaService` `/events` SSE 实时推送 `snapshot / candidate_tool / candidate_delta / candidate_done / group_done`，只读 `list_directory` 正常执行、越权 `propose_file` 被拦截为 `ARENA_READ_ONLY_TOOLS` 且 `daemon.close()` 零阻塞退出。
- `web` 专项 `apps/web/test/tavern-dynamic-assembly.test.mjs`（1 项测试）实证：`buildTavernTurnContext` 提取宏展开后的 `systemPrefix`、`@Depth N` 注入与 `assistantPrefill`。
- `desktop` 专项 `apps/desktop/test/e2e-035-tavern-swipe-arena-sse.test.mjs` 与全量回归（含 `desktop.test.mjs` 白名单核验、`e2e-025`、`e2e-031`）在真实 Windows Electron 窗口实证：酒馆模式发送干净原文并由上游收到角色卡上下文、内联编辑落盘、助手消息「重写」与 `1/2 <-> 2/2` Swipe 翻页，以及工程模式下竞技场通过真 SSE 实时渲染 `list_directory` 只读工具徽标、双方回答与采纳主线回复（本次 5 个 PID 全部退出）。

## 034 · CodeMirror 6 懒加载代码编辑器与验证台受控交互式流式终端

最终八包根 `typecheck`、`test` 均退出 `0`。总计 **309/309** 通过（`contracts` 2、`relay-gateway` 37、`media-channels` 16、`capability-bus` 55、`core` 118、`desktop` 40、`web` 33、`cli` 8），失败、取消与跳过均为 `0`。Vite 构建无任何 `> 500 kB` 单块告警（主 JS chunk `318.04 kB` / gzip `107.67 kB`，独立懒加载 `CodeMirrorEditor` chunk `346.91 kB` / gzip `112.72 kB`，8 套语言包分块 `2.50–87.15 kB`）；`impeccable detect apps/web/src --json` 返回 `[]`，L2 门禁（`-MaxFileLines 800`）`PASS=9, WARN=0, FAIL=0`，2 轮独立对抗式只读代码审查收敛至 `BLOCKING FINDINGS: NONE`（首轮捕获并彻底修复 `sanitizeAnsiSgrOnly` 在 SGR `...m` 紧邻密钥时的词边界漏脱敏阻塞项），`electron.exe` 残留进程为 `0`。证据见 `F:\dev\cache\hlhaya_porta\v3-034-{typecheck,sealed-test}.log`。

- `capability-bus` 专项 `packages/capability-bus/test/check-runner-terminal.test.mjs`（3 项测试）实证：
  - `sanitizeAnsiSgrOnly` 仅保留安全 SGR 色彩码、剥离 OSC/非 SGR CSI/C0 控制符，并在 `\x1b[31msk-proj-...`、`api_key=\x1b[32m...`、`\x1b[33mAuthorization: Bearer ...`、`\x1b[36mghp_...` 与单行 JSON 紧邻 SGR 场景下 100% 脱敏且保留外围 SGR 样式；
  - `interactive` 模式 `writeStdin`、stdin 脱敏回显、`closeStdin` EOF、`\x03` 立即中止与超限滚动输出首尾保留截断（`HEAD_TOKEN_ALPHA` + `TAIL_TOKEN_OMEGA` + `已滚动省略`）。
- `core` 专项 `packages/core/test/terminal-bench.test.mjs`（1 项测试）实证：非法 `../` `cwd` 拦截、高危命令 `409 HIGH_RISK_CONFIRMATION_REQUIRED -> confirmedHighRisk: true` 放行、合法 `sub` 目录交互脚本经 `/events` SSE 推送 + `/stdin` 写入完整退出、`Safe Mode` 开启下 `409 SAFE_MODE` 拒执，以及 `daemon.close()` 后交互子进程树彻底退出（零孤儿 PID）。
- `web` 专项 `apps/web/test/editor-and-terminal.test.mjs`（2 项测试）实证：`parseAnsiSegments` 精准渲染 16 色与粗体/暗色修饰且零 `\x1b` 泄露，以及 `codemirror-languages` 语言标签识别（`TSX / Rust / Python / TXT / Plain Text`）与按需动态加载。
- `desktop` 专项 `apps/desktop/test/e2e-034-editor-and-terminal.test.mjs` 与全量回归（含 `files.test.mjs` 2/2、`phase4-check-runner.test.mjs`）在真实 Windows Electron 窗口实证：`工作区文件 -> src/demo.ts -> 编辑草稿` 挂载 `CodeMirrorEditor`（`.cm-gutters` 与 `TypeScript` 状态栏）、`Ctrl+F` 弹出 `.cm-search` 检索栏、输入并 `Ctrl+S` 精确落盘；切至「验证台」验证高危关键字触发 `[data-terminal-high-risk]` 内联确认与取消、运行受控交互 Node 脚本渲染 `.ansi-fg-green` 着色（`innerText` 零 `\x1b[`）、通过输入条发送 `done-from-e2e` 标准输入直至 `通过` 且无进程残留。

## 032–033 · 模块治理松绑、前端代码分割与工业级 Coding Agent 核心引擎

最终八包根 `typecheck`、`test` 均退出 `0`。总计 **302/302** 通过（`contracts` 2、`relay-gateway` 37、`media-channels` 16、`capability-bus` 52、`core` 117、`desktop` 39、`web` 31、`cli` 8），失败、取消与跳过均为 0；其中桌面包全部 Windows Electron 实窗 E2E（含 `React.lazy` 懒加载分块与 `Ctrl+K` 黏性切区指令）全绿。Vite 构建无任何 `> 500 kB` 单块告警，主 JS chunk 由 `666.88 kB` 降至 `316.67 kB`（gzip `107.04 kB`）。`impeccable detect apps/web/src --json` 返回 `[]`（0 告警），L2 门禁（`-MaxFileLines 800`）`PASS=9, WARN=0, FAIL=0`（全仓最长源码文件 `packages/capability-bus/src/index.ts` 为 `582` 行），2 轮独立对抗式只读代码审查收敛至 `BLOCKING FINDINGS: NONE`，跟踪 `Porta/Electron` 进程残留为 `0`。证据见 `F:\dev\cache\hlhaya_porta\v3-032-033-{typecheck,impeccable,sealed-test}.log`。

- `capability-bus` 新增专项 `packages/capability-bus/test/coding-agent-tools.test.mjs`（10 项测试）实证：
  - `edit_file` 单/多处替换、`replaceAll`、UTF-8 BOM 与 CRLF 保留、多 Hunk LCS 差异预览，及 `TARGET_NOT_FOUND`、`AMBIGUOUS_TARGET`、`OVERLAPPING_EDITS`、`NO_CHANGE`、`PREIMAGE_CONFLICT` 精准拦截；
  - `delete_file` + `restoreBlob` 字节级撤回、`2–24` 文件混合 `propose_changeset` 与第 `25` 文件超限拒写、`applyChangesetAtomically` 中途失败逆序回滚及 `onRollback` 回调验证；
  - `grep_search`（字面量/正则/上下文/`.gitignore`/`.env` 隔离/Junction 逃逸拦截/Bearer 脱敏/`UNSAFE_REGEX` 拦截）、`420+` 文件下 `find_files` / `list_directory(recursive)` / `search_symbols`、`git_status` & `git_diff` 过滤脱敏、`propose_command` 的 `Safe Mode` 与 `COMMAND_TAMPERED` 防篡改、风险标注、超 `128 KiB` 首尾滚动截断、ANSI/密钥清洗及 `1 MiB` vs `1 MiB + 1` 边界。
- `core` 新增专项 `packages/core/test/coding-agent-loop.test.mjs`（5 项测试）实证：
  - 默认 `32` 步上限连续通过 `10` 步工具链与显式 `maxSteps: 3 -> STEP_LIMIT` 终止、6 路只读并发严格保序及写栅栏前后可见性、`TARGET_NOT_FOUND` 与 Zod Schema 错误反馈自纠恢复、同一失败连续第 `3` 次升级提示与第 `5` 次 `TOOL_LOOP_STALLED` 熔断；
  - `delete_file` 审批落盘经 `/api/workspaces/:id/undoFile` 字节级恢复、`propose_command` 确认码与风险提示、以及 2 文件 `changeset` 中途失败回滚后 `file_changes` 精确归位 `'unapplied'` 且重启 `Store` 后审批单维持 `'failed'` 不误翻 `'applied'`。

## 031 · 对话多模同屏竞技场、高阶世界书、逐块 Diff 审阅、网关缓存热力看板与 `3.0.0` 正式封版

最终八包根 `build`、`typecheck`、`test` 均退出 0。总计 **287/287** 通过（`contracts` 2、`relay-gateway` 37、`media-channels` 16、`capability-bus` 42、`core` 112、`desktop` 39、`web` 31、`cli` 8），失败、取消与跳过均为 0；其中桌面包 31 项运行正式 Windows Electron 窗口。全仓源码与测试脚本单文件均严格 ≤ 500 行，`impeccable` 对 `apps/web/src` 返回 `[]`（0 告警），L2 门禁 `PASS=9, WARN=0, FAIL=0`，三轮独立对抗式代码审查收敛至 `0` 阻塞项，跟踪测试进程残留为 0。证据见 `F:\dev\cache\hlhaya_porta\v3-031-sealed-test.log` 与 `v3-031-r3-final.log`。

- Core 专项 `packages/core/test/lorebook-arena-and-hunks.test.mjs` 与规模压测 `packages/core/test/v3-scale-benchmark.test.mjs` 验证：
  - 世界书 A↔B 互引环（`maxDepth = 3`）防死循环、`@Depth N` 与 `Author's Note` 插入、`priorityOrder` Token 预算裁剪，以及嵌套分组/交替/可选量词/未锚定重叠双重复量词防 ReDoS 自动降级字面量子串；
  - 逐块 Diff 尾部换行无损反演（含 `\ No newline at end of file`）、单 Hunk 精确还原、并发篡改与整文件清空漂移拒写（`HUNK_CONTEXT_DRIFT`）；
  - 多模竞技场 `2–3` 路并行流式竞速、跨表事务级 `TURN_ID_RESERVED` / `SESSION_BUSY` 互斥、择优采纳后下一轮上下文纯净度及改选赢家时旧候选 FTS5 索引自动清除；
  - 高负载规模基准实测：**1.2 万条消息** FTS5 检索 `1.67ms`（阈值 `< 50ms`）、**800 节点**无限画布事务写入 `0.20ms`（阈值 `< 16ms`）、**5,200 条遥测** 90 天缓存省钱聚合 `17.62ms`（阈值 `< 80ms`）、**120 词条**递归世界书求值 `0.46ms`（阈值 `< 10ms`）。
- 桌面正式窗口 `apps/desktop/test/e2e-031-arena-lorebook-v3.test.mjs` 实测开启「多模同屏」双路并发竞速并点击「采纳为主线回复」折叠平行分支、在故事模式角色抽屉渲染高阶世界书面板、在右侧文件审阅面板点击第 2 块「退回此块」验证磁盘文本精确保留第 1 块并还原第 2 块，以及在中转路由渲染 90 天缓存命中省钱热力日历（本次窗口 5 个 PID 全部退出）。
- **Windows `3.0.0` 旗舰安装器与净室实机验收**（`F:\dev\build\hlhaya_porta\release-v3\hlhaya-porta-3.0.0-win-x64`，证据 `F:\dev\cache\hlhaya_porta\release-benchmarks\report-d95cd8244fa640c8b7f0d2cfbe0a35df\verification.json`）：
  - `hlhaya-porta-3.0.0-setup-x64.exe`（233,726,441 字节，SHA-256 `1b065345289057ec03aa65c4eba30907a267d022124f6331cfcdb9c539612bc7`）；
  - `portable\Porta.exe`（便携目录总计 707,673,700 字节，覆盖 **1,776** 个逐文件哈希校验载荷、0 符号链接/硬链接，主程序 SHA-256 `f3d12a68fec25c30fa9edc7967b3cd05070303dcb79e6871e8e9e168f70c943f`，清单 `release-files.json` SHA-256 `b0eca265a1ba396372358a01d8e31481d814078093e810e5c7ce8d98c032e0bb`）；
  - 随包工具与许可证合规：`git version 2.56.1.windows.2` 离线建仓校验通过；内置 `ffmpeg version n9.1-7-gb19b76de55-20261130` 与 `ffprobe` 经实机核验零 `--enable-gpl` / `--enable-nonfree` 标志、随包携带对应源码归档 `sources\ffmpeg-source-b19b76de55.tar.gz`，离线合成 1s MP4 并经 `ffprobe` 时长核验通过；
  - 非空目录安装拒绝（退出码 3）、重解析点联接安装拒绝（退出码 4）、重复覆盖安装拒绝（退出码 3）均通过；
  - 三次全新隔离 Profile 冷启动首屏可操作时间分别为 **6.241s、4.795s、5.687s**，后台驻留进程树中位内存工作集分别为 **591.0 MiB、590.8 MiB、594.2 MiB**（隔离桌面下核验托盘宿主并通过 `--quit` 单实例优雅退出，三次主程序退出码均为 `0` 且进程残留均为 `0`）；
  - 三次冷启动均实机调用已安装 `porta.cmd` 的 `--help`、`status`、`doctor`、`switch` 与 `mcp-serve`（stdio JSON-RPC `initialize` 返回 `porta@3.0.0`、未绑仓可见 3 项工具、EOF 退出码 `0`、凭据回显 `false`），首轮端口核验 `127.0.0.1` 隔离、跨端口 401/403 拒绝与诊断 `3.0.0` 脱敏通过；NSIS 静默卸载完整保留非自有文件与三份 `core.sqlite` 用户数据库。

## 030 · `DESIGN.md` 品牌设计契约、`HyperFrames` 确定性动效与 `Tweaks` 免重跑微调

最终八包根 `build`、`typecheck`、`test` 均退出 0。总计 **284/284** 通过（`contracts` 2、`relay-gateway` 37、`media-channels` 16、`capability-bus` 42、`core` 110、`desktop` 38、`web` 31、`cli` 8），失败、取消与跳过均为 0；其中桌面包 30 项运行正式 Windows Electron 窗口（含 `019` 静态 HTML `sandbox=""` 回归全绿）。全仓源码与测试脚本单文件均不超过 500 行，`impeccable` 对 `apps/web/src` 返回 `[]`（0 告警），L2 门禁 `PASS=9, WARN=0, FAIL=0`，跟踪测试进程残留为 0。证据见 `F:\dev\cache\hlhaya_porta\v3-030-sealed-{test,L2}.log`。

- Core 专项 `packages/core/test/design-contract-and-tweaks.test.mjs` 验证 `loadWorkspaceDesignContract` 品牌色板与字体令牌提取、NTFS Junction 重解析点越界拒绝、`extractAndInstrumentTweaksHtml` 与 `bakeTweaksValuesIntoHtml` 非法数值钳制与无损回写，以及 `HyperFramesService` 经内置 LGPL `ffmpeg.exe` `image2pipe` 将 24 帧 PNG 流合成为精确 `24fps / 1.0s` 的 CAS MP4 资产。
- 桌面正式窗口 `apps/desktop/test/e2e-030-hyperframes-and-tweaks.test.mjs` 实测工作区 `DESIGN.md` 主色 `#1f4e3d` 顶栏胶囊识别与系统提示词自动注入、拖动 `Tweaks` 滑杆零额外大模型请求实时驱动 `null` 源沙盒并原地固化参数、点击「导出动效 MP4 芯片」真实走隔离离屏窗口 + 内置 FFmpeg 合成 `MP4-as-chip`、100% 拦截恶意 `http://127.0.0.1:9999/leak.png` 外联探测，以及将生成的 MP4 芯片直接拖入无限画布生成视频节点。

## 029 · 跨区统一角色卡、漫剧分镜三轨时间线与内置 LGPL FFmpeg

最终八包根 `build`、`typecheck`、`test` 均退出 0。总计 **282/282** 通过（`contracts` 2、`relay-gateway` 37、`media-channels` 16、`capability-bus` 42、`core` 109、`desktop` 37、`web` 31、`cli` 8），失败、取消与跳过均为 0；其中桌面包 29 项运行正式 Windows Electron 窗口。全仓源码与测试脚本单文件均不超过 500 行，`impeccable` 对 `apps/web/src` 返回 `[]`（0 告警），L2 门禁 `PASS=9, WARN=0, FAIL=0`，跟踪测试进程残留为 0。证据见 `F:\dev\cache\hlhaya_porta\v3-029-sealed-{test,L2}.log`。

- Core 专项 `packages/core/test/ffmpeg-and-omni-compiler.test.mjs` 调用内置 LGPL `ffmpeg.exe` 现场生成前半红后半蓝测试 MP4 与 440Hz 正弦 WAV，验证 `resolveBundledFfmpeg` 非 GPL 配置断言、`extractVideoTailFrameToCas` 抽取尾帧 PNG 像素确认为蓝色、三轨（2 段裁切视频 + WAV 混音 + 2 条中文 SRT 软字幕）合片经 `ffprobe.exe` 核验含视频/音频/字幕流且时长误差在阈值内，以及 `@角色 + @场景` 全能编译器去重与客户隔离仓防跨区引用。
- 桌面正式窗口 `apps/desktop/test/e2e-029-persona-timeline-ffmpeg.test.mjs` 实测在故事模式新建角色「林默」、切入创作工坊演员表确认同步可见并绑定主立绘与外观锚点、在分镜时间线输入 `@林默` 编译生成首镜视频、点击「取尾帧续接下一镜」自动提取尾帧回填第二镜首帧槽、导入配音 WAV 并修改台词后点击「合片导出 MP4」落盘有效 CAS MP4 与 `.srt`。

## 028 · 原生无限画布（Infinite Canvas）与前后端/MCP 共享 13 类语义操作

最终八包根 `build`、`typecheck`、`test` 均退出 0。总计 **280/280** 通过（`contracts` 2、`relay-gateway` 37、`media-channels` 16、`capability-bus` 42、`core` 108、`desktop` 36、`web` 31、`cli` 8），失败、取消与跳过均为 0；其中桌面包 28 项运行正式 Windows Electron 窗口。全仓源码与测试脚本单文件均不超过 500 行，`impeccable` 对 `apps/web/src` 返回 `[]`（0 告警），L2 门禁 `PASS=9, WARN=0, FAIL=0`，跟踪测试进程残留为 0。证据见 `F:\dev\cache\hlhaya_porta\v3-028-sealed-{test,L2}.log`。

- Core + MCP 专项 `packages/core/test/canvas-store-and-mcp.test.mjs` 通过真实 MCP SDK 调用 `porta_canvas_read` 与 `porta_canvas_apply`，验证全部 13 类画布操作、编组同步平移与 `inverseOps` 逆序精确复原、`baseRevision` 过期 `409` 乐观锁拦截、`fitMediaNodeSize` 等比缩放及客户隔离工作区零串仓读取。
- 桌面正式窗口 `apps/desktop/test/e2e-028-infinite-canvas-mcp.test.mjs` 实测切换「创作工坊 -> 无限画布」、新建提示词卡片、从输出端口拖线至空白处唤起松手派生菜单自动生成并连线图像生成卡、点击「运行节点生成」汇聚上游提示词产出图像结果卡、执行撤销/重做栈，并拉起独立 `mcp-serve` 子进程调用 `porta_canvas_apply` 验证活动窗口实时渲染远程注入节点（本次 6 个进程全部退出）。

## 027 · 左轨五栏合一创作工坊、全域弹簧拖拽总线与快创画廊 3.0

最终八包根 `build`、`typecheck`、`test` 均退出 0。总计 **278/278** 通过（`contracts` 2、`relay-gateway` 37、`media-channels` 16、`capability-bus` 42、`core` 107、`desktop` 35、`web` 31、`cli` 8），失败、取消与跳过均为 0；其中桌面包 27 项运行正式 Windows Electron 窗口（含 `007` 与 `020` 旧工作台兼容回归）。全仓源码与测试脚本单文件均不超过 500 行，`impeccable` 对 `apps/web/src` 返回 `[]`（0 告警），L2 门禁 `PASS=9, WARN=0, FAIL=0`，跟踪测试进程残留为 0。证据见 `F:\dev\cache\hlhaya_porta\v3-027-sealed-{test,L2}.log`。

- Web 专项 `apps/web/test/studio-v3-gallery.test.mjs` 与 Desktop 专项 `apps/desktop/test/native-drag.test.mjs` 验证五栏 `normalizeZoneId` 向后兼容、`@图N` 光标提及插入与删图序号自动重排、四邻域 BFS 连通域透明去底保留内部白色瞳孔、宫格切分尺寸精度，以及原生文件拖出的 CAS `realpath` 包含核验与越界/符号链接拒绝（`UNSAFE_DRAG_PATH`）。
- 桌面正式窗口 `apps/desktop/test/e2e-027-studio-drag-and-gallery.test.mjs` 实测左轨五项标签与 `Alt+3` 切页、按住对话区图片悬停左轨 380ms 弹簧自动切入创作工坊并落入 `@图1`、打开涂鸦批注画板绘制引导箭头与百分比坐标批注钉入库、`@图1` 提及快创生成瀑布流卡片、一键抠图与 `2x2` 宫格切图自动折叠入版本胶片条、`window.porta.startAssetDrag` 导出回执，以及拖入内嵌 ComfyUI `tEXt` 工作流 PNG 自动展开动态参数面板与释放显存。

## 026 · 统一媒体脊柱升级、ComfyUI 全血引擎与防呆参数吸附器

最终八包根 `build`、`typecheck`、`test` 均退出 0。总计 **275/275** 通过（`contracts` 2、`relay-gateway` 37、`media-channels` 16、`capability-bus` 42、`core` 107、`desktop` 33、`web` 30、`cli` 8），失败、取消与跳过均为 0；其中桌面包 26 项运行正式 Windows Electron 窗口。全仓源码与测试脚本单文件均不超过 500 行，`impeccable` 对 `apps/web/src` 返回 `[]`（0 告警），L2 门禁 `PASS=9, WARN=0, FAIL=0`，跟踪测试进程残留为 0。证据见 `F:\dev\cache\hlhaya_porta\v3-026-sealed-{test,L2}.log`。

- `media-channels` 专项 `packages/media-channels/test/comfy-and-snap.test.mjs` 与 `video-snap-and-custom-http.test.mjs` 在本机 `127.0.0.1` 随机端口模拟 ComfyUI HTTP + RFC 6455 WebSocket 服务端与自定义异步 HTTP 生图服务，实测 PNG `tEXt`/`iTXt` 工作流反解、V3 COMBO 缺失节点与缺失 Checkpoint 预检、蒙版逆序上传与 `workflowSha256` 重算、8 字节 Type 1 / Type 4 二进制潜空间预览帧解码、Batch 4 张输出图 SHA-256 核验、`/interrupt` 与 `/free` 显存卸载计数、`seedance / wan / veo / kling / sora` 视频参数自动吸附及 `BlockList` + DNS 私网 SSRF 拦截。
- Core 专项 `packages/core/test/studio-comfy-routes.test.mjs` 验证 `/api/studio/comfy/{inspect,preflight,free,interrupt,recipes}` 完整闭环、`studio_recipes` 持久化及 `/api/studio/jobs/:id/stream` 内存 SSE 实时推送潜空间预览帧且零污染 CAS 磁盘。

## 025 · 羽量级无框极简界面、跟随系统主题体系与酒馆开放格式及开源致谢

最终八包根 `build`、`typecheck`、`test` 均退出 0。总计 **270/270** 通过（`contracts` 2、`relay-gateway` 37、`media-channels` 12、`capability-bus` 42、`core` 106、`desktop` 33、`web` 30、`cli` 8），失败、取消与跳过均为 0；其中桌面包 26 项运行正式 Windows Electron 窗口。全仓源码单文件均不超过 500 行，`impeccable` 对 `apps/web/src` 返回 `[]`（0 告警），L2 门禁 `PASS=9, WARN=0, FAIL=0`，跟踪测试进程残留为 0。证据见 `F:\dev\cache\hlhaya_porta\v3-025-sealed-{test,L2}.log`。

- Web 专项 `apps/web/test/tavern-and-theme-v3.test.mjs` 验证 `system` 模式在系统浅色/深色下自动解析为 `paper`（`#f8f6f0`）与 `modern`（`#131417`）且绝不自动进入 `terminal-night`、PNG `tEXt` `ccv3` 角色卡与世界书解析、`{{char}}`/`{{user}}` 宏展开、`[TAVERN_MODE]` 信封剥离、Character Card V2 双向无损导出导入、`jailbreak/nsfw` 槽自动过滤及损坏文件可读报错。
- 桌面正式窗口 `apps/desktop/test/e2e-025-minimalist-theme-tavern.test.mjs` 实测默认无框收起左轨、日常轮换不进 `terminal-night`、手动开启 `terminal-night`（`rgb(10, 14, 12)`）、`Ctrl+K` 命令面板直达「开源致谢与灵感来源名录」弹窗、真实导入内嵌 `ccv3` 的 PNG 角色卡、开场白跨区切换保留与世界书关键词实时唤醒。

## 024 · 全栈高负载压测、键盘流精修与 Windows 2.0.0 旗舰发布

最终八包根 `build`、`typecheck`、`test` 均退出 0。总计 **267/267** 通过（`contracts` 2、`relay-gateway` 37、`media-channels` 12、`capability-bus` 42、`core` 106、`desktop` 32、`web` 28、`cli` 8），失败、取消与跳过均为 0；其中桌面包 25 项运行正式 Windows Electron 窗口。全仓 358 份 `.ts / .tsx / .css` 源码最长 498 行（严格 ≤ 500 行），`impeccable` 对 `apps/web/src` 返回 `[]`（0 告警），L2 门禁 `PASS=9, WARN=0, FAIL=0`。复核全仓密封测试与安装验收全部跟踪 PID，存活测试进程为 0。证据见 `F:\dev\cache\hlhaya_porta\v2-024-sealed-{test,L2,pids}.{log,json}`。

- 高负载压测 `packages/core/test/high-load-benchmark.test.mjs` 实测单会话 **620 条消息** 会话读取与尾部窗口化载荷耗时达标、FTS5 全文检索毫秒级命中、Git 存档库 **1,020 个提交节点** 双页游标读取、遥测台账 **5,200 条记录** 聚合统计、以及项目知识库 **2,112 个文档分块** BM25 混合检索全部在阈值内完成。
- CLI 专项 `packages/cli/test/doctor-and-switch.test.mjs` 与桌面正式窗口 `phase4-perf-and-polish.test.mjs` 验证 `porta doctor`（`version: "2.0.0"` 且零凭据泄露）、`porta switch` / `porta switch profile cli-fast --yes`、620 条消息默认渲染最近 120 条并按需展开至 240 条、日间暖纸（`rgb(245, 242, 233)`）与夜间磷光（`rgb(0, 0, 0)`）双主题色板、`Ctrl+K` 全局动作直达全部新增工作台抽屉/弹窗、以及 `Escape` 逐层关闭栈（本次窗口 5 个 PID 全部退出）。
- **Windows `2.0.0` 旗舰安装器与实机验收**（`F:\dev\build\hlhaya_porta\release-2.0.0\hlhaya-porta-2.0.0-win-x64`，证据 `F:\dev\cache\hlhaya_porta\release-benchmarks\report-4db2f6d660f54c1cbc150843a3f35404\verification.json`）：
  - `hlhaya-porta-2.0.0-setup-x64.exe`（164,779,087 字节，SHA-256 `031a9d18ee79c9b37db1a0ad0764c8f1580a0081b1876ee8c0cc9d9046fd60d1`）；
  - `portable\Porta.exe`（便携目录总计 526,962,770 字节，覆盖 **1,733** 个逐文件哈希校验载荷、0 符号链接/硬链接，主程序 SHA-256 `1299570ca19d1b19c3e9950a7a55b67d6afa8ccb38e0f427d1510b58036fa63f`，随包 `git version 2.56.1.windows.2`）；
  - 非空目录安装拒绝（退出码 3）、重解析点联接安装拒绝（退出码 4）、重复覆盖安装拒绝（退出码 3）均通过；
  - 三次全新隔离 Profile 冷启动首屏可操作时间分别为 **5.896s、4.683s、4.670s**，后台驻留进程树中位内存工作集分别为 **496.7 MiB、502.4 MiB、497.1 MiB**（当前无 `Shell_TrayWnd` 隔离桌面下核验 `Electron_NotifyIconHostWindow` 托盘宿主创建并通过 `--quit` 单实例优雅退出，三次主程序退出码均为 `0` 且进程残留均为 `0`）；
  - 三次冷启动均实机调用已安装 `porta.cmd` 的 `--help`、`status`、`doctor`、`switch` 与 `mcp-serve`（stdio JSON-RPC `initialize` 返回 `porta@2.0.0`、未绑仓可见 3 项工具、EOF 退出码 `0`、凭据回显 `false`），首轮端口核验 `127.0.0.1` 隔离、跨端口 401/403 拒绝与诊断 `2.0.0` 脱敏通过；NSIS 静默卸载完整保留非自有文件与三份 `core.sqlite` 用户数据库。

## 023 · 桌面超壳（托盘秒切 Profile / 速问小窗）与受控远程通知审批桥

最终八包根 `build`、`typecheck`、`test` 均退出 0。总计 **264/264** 通过（`contracts` 2、`relay-gateway` 37、`media-channels` 12、`capability-bus` 42、`core` 105、`desktop` 31、`web` 28、`cli` 7），失败、取消与跳过均为 0；其中桌面包 24 项运行正式 Windows Electron 窗口。全仓源码单文件均不超过 500 行，`impeccable` 对 `apps/web/src` 返回 `[]`，L2 门禁 `PASS=9, WARN=0, FAIL=0`。全仓日志跟踪进程核查后测试进程残留为 0。证据见 `F:\dev\cache\hlhaya_porta\v2-023-sealed-{test,L2}.log`。

- Core 专项 `remote-bridge.test.mjs` 验证明文非回环 `http://` 端点拒绝（`INSECURE_REMOTE_ENDPOINT`）、未配对账号零出站回复静默丢弃并审计、6 位一次性配对码绑定与防二次复用、待审批项自动脱敏推送、错码/Safe Mode 开启/磁盘前像被外部篡改/重复重放指令全拦截、以及恢复原前像后正确确认码单次批准落盘生效。
- 桌面正式窗口 `phase4-supershell-bridge.test.mjs` 实测托盘首项文案兼容、托盘二级菜单秒切 CLI Profile 生效、托盘一键解除全部上游冷却、托盘唤起速问悬浮小窗流式回答并一键在主工作台展开完整会话，以及通过弹窗完成 DPAPI 加密保存 Bot 凭据（核验 `core.sqlite` 与 `credentials.sqlite` 零明文残留）、6 位码配对与远程确认码单次批准闭环。

## 022 · 多阶段受控研发流水线与回归评测沙盒

最终八包根 `build`、`typecheck`、`test` 均退出 0。总计 **262/262** 通过（`contracts` 2、`relay-gateway` 37、`media-channels` 12、`capability-bus` 42、`core` 104、`desktop` 30、`web` 28、`cli` 7），失败、取消与跳过均为 0；其中桌面包 23 项运行正式 Windows Electron 窗口。全仓源码单文件均不超过 500 行，`impeccable` 对 `apps/web/src` 返回 `[]`，L2 门禁 `PASS=9, WARN=0, FAIL=0`。全仓日志跟踪进程核查后测试进程残留为 0。证据见 `F:\dev\cache\hlhaya_porta\v2-022-sealed-{test,L2}.log`。

- Core 专项 `pipelines-and-eval.test.mjs` 验证契约路径与可写目标重叠拒绝（`CONTRACT_FILE_READONLY`）、首轮检查非零自动触发第 2 轮返工并通过独立只读审查锁定 `deliverySha256`、外部篡改契约触发 `CONTRACT_DRIFT` 安全挂起、超调用硬上限触发 `BUDGET_EXCEEDED` 安全挂起、以及双候选模型批量回归对比中 `unknownUsageCount` 独立统计不按 `$0` 混算。
- 桌面正式窗口 `phase4-pipelines-eval.test.mjs` 实测从对话协作抽屉开启「多阶段流水线」跑通「首轮改码失败 → `018` 检查门禁自动触发第 2 轮返工 → 第 2 轮检查通过 → 独立只读审查通过 → 精确花费与交付 SHA 锁定」，并切换至中转路由「批量回归对比」弹窗完成双候选模型 `100% vs 50%` 断言对比表渲染与持久化。

## 021 · 本地混合检索项目知识库（Local Hybrid RAG Vault）

最终八包根 `build`、`typecheck`、`test` 均退出 0。总计 **260/260** 通过（`contracts` 2、`relay-gateway` 37、`media-channels` 12、`capability-bus` 42、`core` 103、`desktop` 29、`web` 28、`cli` 7），失败、取消与跳过均为 0；其中桌面包 22 项运行正式 Windows Electron 窗口。全仓源码单文件均不超过 500 行，`impeccable` 对 `apps/web/src` 返回 `[]`，L2 门禁 `PASS=9, WARN=0, FAIL=0`。全仓日志跟踪进程核查后测试进程残留为 0。证据见 `F:\dev\cache\hlhaya_porta\v2-021-sealed-{test,L2}.log`。

- Core 专项 `knowledge-vault.test.mjs` 验证未配向量渠道时的纯本地 BM25 零报错检索、敏感凭据脱敏后外发 `/v1/embeddings`、无改动二次同步 **0 重复 Embedding 请求**、无字面重合词时的向量余弦重排命中、个人仓与 `clientProjectIsolated` 客户仓双向零串仓硬隔离、以及对话 `useKnowledgeVault` 证据注入与 `knowledgeCitations` 水合。
- 桌面正式窗口 `phase4-knowledge-vault.test.mjs` 实测双工作区（个人仓 vs 客户隔离仓）增量索引 `0:2` 零重复请求、混合模式检索命中、客户隔离仓搜索个人仓词条 0 命中、对话开启「挂载知识库」提问后点击底部引用证言芯片自动展开右侧共享文件面板定位 `docs/architecture.md` 对应行。

## 020 · 图像与视频工作台 2.0（交互式蒙版画板、分镜故事板与对比检视）

最终八包根 `build`、`typecheck`、`test` 均退出 0。总计 **258/258** 通过（`contracts` 2、`relay-gateway` 37、`media-channels` 12、`capability-bus` 42、`core` 102、`desktop` 28、`web` 28、`cli` 7），失败、取消与跳过均为 0；其中桌面包 21 项运行正式 Windows Electron 窗口。全仓源码单文件均不超过 500 行，`impeccable` 对 `apps/web/src` 返回 `[]`，L2 门禁 `PASS=9, WARN=0, FAIL=0`。全仓日志跟踪进程核查后测试进程残留为 0。证据见 `F:\dev\cache\hlhaya_porta\v2-020-sealed-{test,L2}.log`。

- Core 专项 `studio-v2.test.mjs` 验证伪造非 PNG 蒙版字节拒绝、真实 RGBA PNG 蒙版上传 CAS 去重与 `style_ref` 父资产血缘绑定、双镜头故事板绑定文稿行区间及修改文稿后的 `doc_changed` 旧/新哈希漂移告警、越界导出路径拦截与 `lineage.json` 归档哈希核验。
- 桌面正式窗口 `phase4-studio-v2.test.mjs` 实测在 Canvas 蒙版画板涂抹笔触导出 CAS PNG 蒙版并自动回填配方完成 `/v1/images/edits` 局部重绘、开启 A/B 对比检视调节叠映分割比例与左右并排、切换分镜故事板完成双镜头文稿行绑定→首帧图生成→第一镜流转视频串联→分镜链连播→导出 `storyboard-archive/lineage.json` 及资产文件，并在磁盘改动文稿后重检触发分镜级漂移告警。

## 019 · 多模态视觉/文档输入与右侧受控 Artifact 预览舱

最终八包根 `build`、`typecheck`、`test` 均退出 0。总计 **256/256** 通过（`contracts` 2、`relay-gateway` 37、`media-channels` 12、`capability-bus` 42、`core` 101、`desktop` 27、`web` 28、`cli` 7），失败、取消与跳过均为 0；其中桌面包 20 项运行正式 Windows Electron 窗口。全仓源码单文件均不超过 500 行，`impeccable` 对 `apps/web/src` 返回 `[]`，L2 门禁 `PASS=9, WARN=0, FAIL=0`。全仓日志跟踪进程核查后测试进程残留为 0。证据见 `F:\dev\cache\hlhaya_porta\v2-019-sealed-{test,L2}.log`。

- 网关专项 `multimodal-four-protocols.test.mjs` 逐协议核验 `openai-chat`、`openai-responses`、`anthropic-messages`、`gemini-native` 的图像出站序列化与 `clientInput` 入站解析，解码还原的原始 PNG 字节 `sha256` 100% 一致。
- Core 专项 `multimodal-attachments.test.mjs` 验证伪造 PNG 魔数拒绝、真实 PNG 上传与 CAS 去重、二进制及非法后缀文档拦截、450 行日志自动脱敏并截断至前 400 行、以及回合出站实收图像 `sha256` 一致性。
- 桌面正式窗口 `phase4-multimodal-artifacts.test.mjs` 实测剪贴板粘贴 PNG 截图与拖拽 420 行日志挂载芯片、上游实收原始图像 `sha256` 一致、以及在右侧沙盒预览舱检视含内联探测脚本的 HTML 与 SVG 产物：确认不透明源隔离生效，内联脚本读取 `localStorage`、`window.top.porta` 及请求回环探针端口均被 100% 拦截（探针命中数 `0`）。

## 018 · 工作区受控验证台与报错直达修复闭环

最终八包根 `build`、`typecheck`、`test` 均退出 0。总计 **253/253** 通过（`contracts` 2、`relay-gateway` 36、`media-channels` 12、`capability-bus` 42、`core` 100、`desktop` 26、`web` 28、`cli` 7），失败、取消与跳过均为 0；其中桌面包 19 项运行正式 Windows Electron 窗口。全仓源码单文件均小于 500 行，`impeccable` 对 `apps/web/src` 返回 `[]`，L2 门禁 `PASS=9, WARN=0, FAIL=0`。全仓日志跟踪进程核查后测试进程残留为 0。证据见 `F:\dev\cache\hlhaya_porta\v2-018-sealed-{test,L2}.log`。

- Core 专项 `check-runner.test.mjs` 验证 ANSI/OSC 终端控制序列剥离、多语言诊断报错栈（TypeScript `tsc`、Node、Python、Rust）路径收敛与 `.env`/越界路径拦截、宿主预设检查只读保护、双层子进程树实时流式日志与手动取消后父子进程 100% 退出零残留、检查输出敏感凭据自动脱敏、以及 `buildFailureHandoff` 报错行周边源码选区与实时 `sha256` 组装。
- 桌面正式窗口 `phase4-check-runner.test.mjs` 实测展开 `WorkspaceDock` 切换至「验证台」、弹窗登记受控检查、运行长时流式脚本并手动点击「停止检查」确认子进程 PID 已退出、运行编译校验触发 `TS2322` 报错后点击 `src/calc.ts:6` 定位芯片自动切回文件浏览区高亮第 6 行、点击「发送失败摘要到当前对话」自动携带带 `sha256` 源码选区与脱敏摘要送入对话输入舱、模型提交修复补丁获批落盘后重跑检查转为「通过」（`exit 0`）。

## 017 · 工作区智能上下文引擎与多文件原子变更集

最终八包根 `build`、`typecheck`、`test` 均退出 0。总计 **251/251** 通过（`contracts` 2、`relay-gateway` 36、`media-channels` 12、`capability-bus` 42、`core` 99、`desktop` 25、`web` 28、`cli` 7），失败、取消与跳过均为 0；其中桌面包 18 项运行正式 Windows Electron 窗口。全仓源码单文件均小于 500 行，`impeccable` 对 `apps/web/src` 返回 `[]`，L2 门禁 `PASS=9, WARN=0, FAIL=0`。全仓日志跟踪进程核查后测试进程残留为 0。证据见 `F:\dev\cache\hlhaya_porta\v2-017-sealed-{test,L2}.log`。

- Core 专项 `context-and-changeset.test.mjs` 验证 `searchSymbols` 精确行区间与字节 `sha256`、`@git:unstaged` 自动排除受保护 `.env` 且经 `redactSecrets` 脱敏注入、三文件原子变更集在单文件被外部篡改时整批零写入回滚（第 1 个既有文件原字节保留且第 3 个新建文件零残留）、三文件正常批准后一次性落盘并记入 `file_changes`、以及节点 Rewind 在外部手改时拒绝强覆与正常一键撤回全部三处文件（新建文件安全移除）并派生新分支会话。
- 桌面正式窗口 `phase4-context-changeset.test.mjs` 实测行首 `/review` 指令模板展开、`@computeScore` 符号选区芯片与 `@git:unstaged` 脱敏上下文芯片注入第一轮请求、第二轮三文件原子变更集审批落盘、以及点击第 2 条消息「回溯」弹窗一键分叉并撤回三处受控文件修改（回环上游实收 3 次，窗口 5 个进程全部退出）。

## 016 · 对话工作台深水区

最终八包根 `build`、`typecheck`、`test` 均退出 0。总计 **249/249** 通过（`contracts` 2、`relay-gateway` 36、`media-channels` 12、`capability-bus` 42、`core` 98、`desktop` 24、`web` 28、`cli` 7），失败、取消与跳过均为 0；其中桌面包 17 项运行正式 Windows Electron 窗口。全仓源码单文件最长不超过 495 行，`impeccable` 对 `apps/web/src` 返回 `[]`，L2 门禁 `PASS=9, WARN=0, FAIL=0`。全仓日志提取的 148 个测试进程 PID 核查后存活测试进程为 0。证据见 `F:\dev\cache\hlhaya_porta\v2-016-sealed-{test,L2}.log`。

- Core 专项 `session-workbench.test.mjs` 验证 1.0/015 旧 SQLite 库启动自动补列与全量 FTS5 回填、中文双字词与下划线/驼峰标识符混合命中、`redactSecrets` 摘录脱敏、`interrupted_partial` 半截消息与软删会话排除、未进回收站直接 Purge 拒绝、Purge 后保留 `usage_logs` 累计计费且上移子分支谱系、`porta-native` 压缩后上游请求消息收缩、以及官方 Codex 引擎压缩后自动解绑旧线程并触发 `thread/start` 重建压缩上下文前缀。
- 桌面正式窗口 `phase4-workbench-pro.test.mjs` 实测悬停菜单重命名与置顶排序、移入回收站恢复与彻底删除、全文检索跳转高亮目标 `#message-<id>`、双栏分叉对照视图（共同分叉边界 `#2`、分叉后回合与用量对照）以及自定义压缩摘要落库后发送第三轮对话（回环上游实收 4 次且早期已压缩原文未重复外发，本次窗口 5 个进程全部退出）。

## 015 · 外部客户端挂载 Porta

最终根 build、typecheck 通过。8 个包的根测试 247/247，失败、取消及跳过均为 0。桌面包 23/23，其中 16 项使用正式 Windows Electron 窗口。复核日志中 171 个不同 PID，本次测试进程存活 0。号码 7336 已由 services.exe 启动的 svchost.exe 复用。扫描 449 份源码及脚本，最长 495 行，impeccable 返回 `[]`。L2 通过 9 项，警告和失败均为 0。根日志位于 `F:\dev\cache\hlhaya_porta`，测试、进程和 L2 分别见 `v2-015-sealed-test.log`、`v2-015-sealed-pids.json`、`v2-015-sealed-L2.log`。

- 从真正的扩展页分别复制五种片段，逐字核对环回测试剪贴板，用官方 SDK 在含空格的程序、CLI 与授权根路径下逐一启动。Antigravity 的无根片段列出 3 项工具，Claude Desktop、Codex、Cursor、OpenCode 有根片段各列出 10 项，五次读取均返回 daemon/sqlite ready。未知客户端与未授权根的剪贴板写入为 0，正式窗口及 stdio 子进程共 10 个 PID 退出。证据 `F:\dev\cache\hlhaya_porta\015-window-mcp.log`。
- CLI 公共入口与真实 Core 的 SDK 集成专项 4/4。覆盖同一配置重复确认、他进程确认、原件漂移、快照重存、客户仓隔离、工作区原目录替换、单次取消及 Core 重启后旧绑定拒绝。原始标准输出初始化仅有一帧协议，EOF 退出码 0，9 个本次 PID 已退出，推理调用 0。证据 `F:\dev\cache\hlhaya_porta\015-cli-stdio\final.log`。
- 独立复核发现旧绑定在异步 Git 调用途中被关闭后仍可能继续。Core 将请求、工作区绑定和守护进程的取消信号传给 Git 和 AOCI，写记忆前重新核验；Profile 的配置提交在持久化意图前核取消。受控文件名、预算标签和复核结论统一脱敏，搜索也核对脱敏后的可见内容。
- 最终取消、复核边界与脱敏专项 4/4。首轮完整仓 244/244 后，复验最终代码时，006 旧用例的回环 HTTP 管理请求返回 ECONNRESET。该次未记录请求方法和路由。双树夹具改为每次使用独立连接，并在活动回合中异步等待测试方 Git，不重放管理写操作。
- 006 双树专项 8/8，三次实际 GET/GET/POST 使用三个独立套接字，模拟丢回执的 POST 只收到一次。另一次全仓运行在 010 的裸 PID 判活断言返回意外结果，历史日志未记录该 PID 当时的进程身份。改为将夹具自报的 PID 逐一对应到 Node spawn 事件捕获的 ChildProcess，再核对每个实例已退出；定向一次确认 15 个实例退出。
- Windows PowerShell 在非标准 AppData 布局下把 8,620 字节模块分析缓存写到 F 盘测试进程的 CWD。按受控进程身份和实际 ACL 命令复现后，根测试用户改用标准 `%USERPROFILE%\AppData\Local` 布局，直接继承环境的 PowerShell 用 `PSModuleAnalysisCachePath=NUL`。经实际私有配置文件发布与读回，净室 ACL 运行产生的 27,317 字节缓存全部留在 F 盘私有 Local，测试退出后整份用户资料已回收。旧缓存已归集，工作树未再出现缓存。证据 `F:\dev\cache\hlhaya_porta\015-team-transport\root-env-final.log`。
- Web 专项 3/3，完整包 28/28。Python 标准库解析四种 Codex TOML 组合，含中文及空格的程序、参数、环境逐项还原。构建从打包器的实际模块清单核验八份原版许可证、版本与内容摘要。Windows SID 隔离身份临时缓存依本机清理规则归集到 `F:\Codex\待清理\2026-12-04\hlhaya_porta-015-mcp-window` 和同级 `hlhaya_porta-015-cli-stdio`。

## 014 · 六客户端、配置迁移与预算

Windows x64，F 盘隔离身份和本机回环上游。根测试 234/234，取消、跳过和待办均为 0。桌面包 22/22，其中 15 项使用正式 Windows Electron 窗口。8 包构建和类型检查通过，432 份源码最长 495 行，82 份测试文件，impeccable 输出 `[]`；L2 为 9/0/0。窗口用例回收各自跟踪的子进程，另从全仓日志提取 143 个不同 PID，复核创建时间、进程名及父进程后测试进程存活 0。日志 `F:\dev\cache\hlhaya_porta\v2-014-cert-test.log`、`v2-014-cert-L2.log`、`v2-014-cert-pids.json`。

- 正式六客户端窗口实际执行预览、取消、外部编辑冲突、接管、切模、保存与恢复 Profile、令牌轮换及逐字节还原。六客户端共用一次轮换，回执 9.88 秒，模型生成请求 0，本次 5 个 PID 退出。日志 `F:\dev\cache\hlhaya_porta\014-six-ui-idle.log`。
- 在正式预算窗口下载配置包，读回文件与界面导出文本逐字节一致。嵌套敏感字段、已有名称及预览后的并发新增均拒绝。定价模型触发 80% 告警和 100% 拦截，组内切至 B。两次严格点名均返回 HTTP 429 和 `BUDGET_HARD_STOP`。手动放行只增加一笔 A。两次启动合计 A 实收 3 次、B 实收 4 次，已定价、用量未知、计数不全、未定价各为 3、1、1、1。两次启动的 10 个 PID 退出。日志 `F:\dev\cache\hlhaya_porta\014-budget-429.log`。
- 旧四客户端 SQLite 模拟库升级、失效预览和写入中途回滚均纳入六客户端及迁移专项，18/18。用发行装配脚本加载离线安装的 YAML 包，核对 ISC 许可与 1,278 项载荷指纹。参考费率按 2026-11-21 的固定版本取值，金额复算覆盖三种缓存统计规则和历史费率冻结。

- Web 的审批和队列用例在旧夹具短超时下暴露两个可复现的失败：首帧延迟 3.5 秒触发 TTFT_TIMEOUT，入队前等待 5.5 秒触发 IDLE_TIMEOUT，原回合结束后队列已被消费。两个业务用例改用产品默认超时，并核对活动回合、审批、队列及最终两个回合的状态。相同延迟重放修前 1/3、修后 3/3，独立私有用户下连续两次 Web 包 25/25。日志 `F:\dev\cache\hlhaya_porta\v2-014-web-delay-{before,after}.log`。历史全仓失败未记录终态码，本次重放验证了两条失败路径。
- 输运与预算联合测试 39/39。实际 TCP 拒连、TLS 校验失败或异步授权中途取消都保留放行次数。恢复同一回环端口后首个真实 HTTP 请求才消耗额度。取消时上游收到 0 字节，终态收据在在途写入完成后更新。重放同一 operationId、换范围复用或跨 UTC 日提交均有反例。日志 `F:\dev\cache\hlhaya_porta\014-budget-wire-boundary.log`。
- 首轮全仓复现官方引擎已收到 turn/start、Porta 尚未收到回执时的插话竞态。用受控引擎故意延后回执，修复后原回合完成、仅产生一次后续回合，审批和退出正常。首次建库把 WAL 和子表建表移入正确顺序后，六客户端专项的冷启动 ready 为 2.24 秒。
- Windows 夹具根在创建时使用当前用户 SID 的私有、可继承权限。直接实窗和根用例各复核一次，向本次新目录放开 Everyone 读取后校验拒绝，公共父目录权限逐字节一致。日志 `F:\dev\cache\hlhaya_porta\014-package-cache\private-dacl.log`。

## 013 · 零配置引擎与私有渠道

2026-12-04，Windows x64。根 build、typecheck、test 均退出 0。76 个测试文件，215/215 通过，失败、取消、跳过均为 0。桌面包 19/19，其中 14 项启动真实 Electron；Web 22/22。全部 Web 源码 impeccable 返回 `[]`。最长源码 492 行。L2 为 PASS 9、WARN 0、FAIL 0。根命令、PID 与扫描证据在 `F:\dev\cache\hlhaya_porta\v2-013-accepted-*`。日志列名的 136 个不同 PID 没有存活的原进程；一个 PID 在测试结束后由其他进程复用。新增两项窗口测试还在各自退出点核验了子进程。

- 聊天输入舱从空配置启动。有效管理令牌直接提交合法程序路径返回 403，随后用户在系统文件选择器选同一个程序，费用确认后通过一次文件审批。恢复窗口读回原选择与模型；显式宿主配置优先。三次启动及夹具共 33 个本次 PID 退出。旧桌面产物与新 Core 混用时收到了授权拒绝，统一重建后通过。另从隔离的空数据库发现本机官方 0.153.4 npm 入口，校验 JS 和原生程序的 SHA，实际完成 initialize，生成与登录请求均为 0、3 个 PID 退出。官方二进制证据在 `F:\dev\cache\hlhaya_porta\013-engine-sandbox\zero-config-official-npm.json`。
- 私有渠道在两处独立回环端点实测。A 收到 4 次请求，包括别名转译后的模型名、固定工具调用与对应结果。B 收到 6 次，旧域密钥到 B 为 0。启停、编辑、取消删除、确认解除组引用、DPAPI 忙锁拒绝与重启清理均经正式页面验证。两次桌面启动共 10 个 PID 退出，数据库和窗口日志未检出两端测试密钥。读取密钥期间换端点时，模型发现返回 409，旧地址收件数为 0。静态渠道单次超时后仍可读回诊断快照，未切换备用。
- 引擎夹具批量清理受本机策略拒绝，五个已停用的普通目录与清单已归集到 `F:\Codex\待清理\2026-12-04\hlhaya_porta-013-engine-settings`。保留 F 盘阶段构建及复验日志用于定位回归。

## #06 品牌版 · 012 补交与旗舰版 Stage 0

2026-12-04，Windows x64，Node 24.22.1，Electron 45.6.0。八包根 build、typecheck、test 均退出 0。71 个测试文件共 203/203，失败、取消与跳过均为 0。desktop 包 16/16（含 IPC 与打包资源检查），Web 19/19。L2 为 PASS 9、WARN 0、FAIL 0，impeccable 对全量 Web 源码返回 `[]`，源码最长 492 行。根测试结束复查日志中 140 个不同 PID，存活 0。根命令、扫描结果和 PID 证据位于 `F:\dev\cache\hlhaya_porta\v2-stage0-final-*`。

首次发送回归通过真实 Core 与本地上游复现同时按 Enter 和点击发送。第一次创建失败，原文仍在且上游为零；随后重试仅建一个会话、一个回合和一次上游请求。正式窗口从配色台解码七个候选 SVG 与两张裁切图板，验证 day / night 切换；图像工作台填入 Seed 73 和文稿后收起，再展开仍保留两项。首轮发现用例重复等待已经关闭的抽屉，以及高级参数有值时无法收起。已按可见控件修复并完整复验。

品牌版发行目录为 `F:\dev\build\hlhaya_porta\release\brand-06\hlhaya-porta-1.0.0-win-x64`。安装器 164,461,793 字节；便携目录 524,532,093 字节，清单覆盖 1,437 个载荷文件。三枚七层 ICO、四态 PNG 与审定源逐字节一致，Windows 资源可从仓内三份 SVG 复建。安装器 SHA-256 为 `4d256afb033cdcdd6bf9ff79ac9c95da90d474d9861069ce1dbbdaa2cc276519`，便携主程序为 `856c6cdfdc017ca6a67aa5ff52fa0967b52fe2c850c754dec4e3623a53447ae3`。历史 012 原包保留在原路径。

实装三次使用新用户资料，首屏可操作分别为 4497、3244、3250 ms，托盘进程树工作集中位数分别为 482.7、481.9、480.9 MiB。单独启动便携版为 4547 ms、482.6 MiB。两种形式的诊断为 1.0.0 / schema 1，无凭据回显；两个端口交叉使用令牌得到 403、401，合法模型目录为 200，生成请求为 0。共跟踪 20 个桌面进程与 8 个 CLI 进程；卸载后用户文件与资料保留。安装器和主程序各验证七层品牌资源，均未做 Authenticode 签名。完整实装样本、载荷校验与便携样本在 `F:\dev\cache\hlhaya_porta\brand-06-acceptance`。

## 012 · Windows 1.0.0 发行实测

最终根 build、typecheck、test 均退出 0，8 个包、70 个测试文件、201/201 通过，失败和跳过均为 0。正式窗口用例含原生保存框。L2 为 PASS 9、WARN 0、FAIL 0；impeccable 输出 `[]`；业务、测试和发布脚本的最大单文件为 485 行。根门禁证据在 `F:\dev\cache\hlhaya_porta\phase3-012-final-{build,typecheck,test,L2}.log`。

最终安装器 `hlhaya-porta-1.0.0-setup-x64.exe` 为 163,709,110 字节，SHA-256 为 `ade183a42e9876a019ae9afa61cfd4235d51b779211aae1a2d1b6135f69707fc`。独立目录为 523,534,972 字节；除清单本身外，1,433 个载荷文件的摘要全部匹配，链接数为 0。安装器与桌面 EXE 均未签名。生产和正式窗口验收运行 Electron 45.6.0；工作区沿用锁定的 Electron 45.5.0 开发类型。

| 首次建库样本 | 首屏可操作 | 托盘进程树工作集中位数 |
|---|---:|---:|
| 1 | 4,124 ms | 478.3 MiB |
| 2 | 2,839 ms | 478.2 MiB |
| 3 | 2,852 ms | 481.3 MiB |

每次退出所有产品进程后使用新的 F 盘 profile，保留 Windows 文件缓存。每轮工作集取五次采样的中位数，共享内存页可能重复计入。每轮随包 CLI 实测 help/status，15 个桌面进程与 6 个 CLI 进程全部退出。实装包交叉使用两种作用域令牌分别返回 403/401，合法推理口模型目录返回 200。卸载后用户追加的文件和配置数据库仍在。独立验收记录为 `F:\dev\cache\hlhaya_porta\release-benchmarks\report-c826e2af7649452c9c3685ed5a0260aa\verification.json`。

诊断导出通过正式页面两次打开系统“另存为”，使用隔离 Documents，分别取消和保存一条健康记录。导出文件不含测试密钥、DPAPI 密文字节、管理令牌与路径。首轮发现测试驱动误选目录输入框；后续按预填文件名定位、写入并读回，再确认保存。用随包 Core 编译产物重跑官方 0.153.4，7 次回环 POST、3 次真实命令审批、工作区写入 0、残留 PID 0。证据另见 `012-diagnostics-window.log`、`012-portable-official.log` 和 `012-pid-audit.json`。

## 011 · CLI、巡检与托盘

8 个工作区包根 build、typecheck、test 均退出 0，68 个测试文件，198/198 通过，跳过 0。源码最长 480 行；L2 为 PASS 9、WARN 0、FAIL 0。正式页实际建立 4 条持久化规则，2 张提案分别确认和忽略，托盘状态随之清除。Git 连败 3 次后暂停，工作区原字节一致，上游仅收到 1 次无凭据 HEAD，生成回合数 0。该窗口跟踪的 5 个进程全部退出。

独立 CLI 子进程通过本 SID 握手，拒绝权限继承的握手副本，完成会话查询、配额、一次回环问答、四步配置预览/应用/Profile/还原。重启后原规则在真实计时器触发时重新执行。丢失响应重试复用原请求 ID，旧恢复请求不覆盖后来的暂停。日志位于 `F:\dev\cache\hlhaya_porta\phase3-011-final-{build,typecheck,test,L2}.log`；最终 Web 版本另跑根 typecheck（含 build），记录在 `011-frozen-root-typecheck-with-build.log`。

## 010 · 官方引擎与按次审批

Windows 正式工作树根 build、typecheck、test 均退出 0。60 个测试文件，189/189 通过，跳过 0。源码最长 480 行。L2 为 PASS 9、WARN 0、FAIL 0。日志为 `F:\dev\cache\hlhaya_porta\phase3-010-final-{build,typecheck,test,L2}.log`。

同一构建另用官方 0.153.4 完成文本流及三次真实命令审批。未登记命令和人为拒绝的已登记命令均收到 decline；单次 accept 后运行时实际返回 v24.22.1。共 7 次回环 Responses POST、工作区写入 0、跟踪 11 个进程、残留 0。记录在 `F:\dev\cache\hlhaya_porta\010-final-official.log`。本机官方模型工具目录未提供 apply_patch，真实文件前像及实际落盘使用同协议的本机夹具在正式窗口验证。窗口覆盖关闭至托盘后继续引导、明确无活动回合仅续发一次、未知回执重启仍 held。另有回归覆盖原生工具步拒领已绑定其他引擎计费来源的消息。

## 009 · 双端口、缓存亲和与四客户端配置

根 build / typecheck / test 均退出 0，55 个测试文件，184/184 通过，跳过 0；L2 为 PASS 9、WARN 0、FAIL 0。正式 Windows 窗口覆盖预设确认、路由组、遥测、四个客户端的配置预览与取消、前像冲突、Profile、令牌轮换、原生恢复。隔离验收在 F 盘临时用户目录运行，配置场景上游生成请求 0，本次窗口及其子进程全部退出。四协议回环推理和管理口交叉令牌拒绝另有独立集成测试。

复验日志位于 `F:\dev\cache\hlhaya_porta\phase3-009-final-{build,typecheck,test,L2}.log`。曾捕获 Windows 文件共享期间原子替换返回 EPERM，修复后回归确认重试前重新校验前像。另对首次 AOCI 扫描单独设置超时，保留对正常交互的原等待上限。

## Phase 3 开场 · Windows 六分区与四态托盘

根 build、typecheck、test 退出码均为 0。47 个测试文件，共 152/152 通过，跳过 0。Electron 45.6.0 实窗验证覆盖 DPAPI 重启鉴权 2/2、52 个真实 Git 提交、12 次本机模拟推理以及双树托盘驻留后继续复核。验收核对了本次拉起的 PID 已退出。四态优先级与导出脱敏各新增一条回归。L2 为 PASS 9、WARN 0、FAIL 0。

复现时把用户目录、临时文件和工具配置指向 F 盘沙盒。日志位于 `F:\dev\cache\hlhaya_porta\phase3-stage0-isolated-{build,typecheck,test,L2}.log`。曾捕获磁盘先于 SQLite 收据可见、并发刷新期间按钮重建、Windows 目录选择器控件尚未就绪三种验收时序，已按实际收据和控件状态等待。

## 008 · 扩展、记忆、遥测与 AOCI

Windows Electron 正式六区页面、Node 24.22.1、pnpm 11.21.0。已授权内部仓录入两条个人偏好与一条仓库记忆。客户仓强制 includeGlobalUser=true 时结果仍为零条私有记忆；真实客户模型请求中三段私有正文均出现 0 次，客户自己的会话记忆正常出现。按聊天正文和标题检索，客户只取回本仓会话。没有已压缩摘要时取已提交的用户/助手正文摘录，不纳入工具输出和推理片段。

独立 Node 回环上游共收到 9 次 planner 调用。8 条已知记录共 256 输入、56 输出、64 缓存，8 个可比样本命中率 25%，其余 1 笔用量未知。在各自通道/模型组中另验 executor 和 reviewer 各 2 条。Anthropic 计数器输入 10、缓存读 90、缓存创建 100 时为 45%，缺少创建字段的同组样本不计比值。同源只读余额 GET、外站跳转拒绝与未登记端点拒绝均有回归。

首轮模型只看见延迟摘要，检索后出现完整 MCP Schema。进程环境不含 Porta 凭据或令牌，写工具经批准只执行一次。Safe Mode 阻断旧实例和第三方技能。Windows 技能名大小写、异步读取与枚举时停用、审批后重新启用原名均已覆盖。真实 rc2 索引两棵工作树各 292 项，分别漂移 0 和 1，巡检前后索引原始文件及哈希完全一致。额外把临时仓 README.md 移出工作树，真实 rc2 返回 missing/stale/unbaselined/orphan = 0/0/0/1，正式页面总漂移计 1。定向证据为 `008-aoci-orphan-verification.json`。正式窗口含模型上游与两个先后启动的 MCP 回收共 8 个 PID。定向证据为 `F:\dev\cache\hlhaya_porta\008-desktop-insights-final.log`。

根 build、typecheck、test 退出 0。44 个测试文件，包计数 1、18、12、34、60、10、13，总计 148/148，跳过和失败 0。L2 通过 9 项，告警和失败 0。源码最大 474 行。日志在 `F:\dev\cache\hlhaya_porta\008-final-{build,typecheck,test,L2}.log`。新增的 MCP HTTP 传输复用锁内 eventsource-parser 3.0.6。官方 npm registry 核验了冻结锁的 134 项供应链策略，完整结果见 `008-final-install.log`。业务模型、媒体和扩展联调全部在本机完成。

## 007 · 正式图像、视频工作台与原单恢复

根 build/typecheck/test 全部退出 0。36 个测试文件，七包分别通过 1、17、12、30、51、9、12 例，合计 132/132，失败和跳过均为 0。根日志位于 `F:\dev\cache\hlhaya_porta\007-final-{build,typecheck,test,L2}.log`。

Windows Electron 正式工作台三次冷启动，回环图像 generations 1 POST、含参考与蒙版的 edits 1 POST、ComfyUI 1 POST。生成文稿 SHA 前缀 d7338365，工作流前缀 2c96caf8，seed 73。用 PNG（8373b527…d4161e）做视频首帧，关闭整个宿主后按 job-1 续轮询，保持 1 POST。第二笔受理后故意断开回执，重启按原幂等键查得 job-2，仍为 1 POST。AVI（36170133…7a35a）两帧像素及 CAS 文件原始哈希一致。改动文稿至 b2f580fa…d697 与 seed 至 97 后，页面显示两项差异。定向窗口的 15 个 PID 均退出。完整哈希、计数和 PID 见 `007-desktop-studio.log`。

审查补测覆盖截断 PNG 在导入前被拒、凭据缺失时零出网、用户未确认文稿外发时零出网、同渠道 ID 改地址不能查或取消旧单、临时取件失败沿原单恢复、非法远端产物停止轮询、首帧尚在加载时禁止遗漏素材提交。验收使用本地协议端，实际商业供应商与实际余额未接入。

## 006 · 双树分工、改版与托管

Windows、Node 24.22.1、pnpm 11.21.0。根 build、typecheck、test 均退出 0。32 个测试文件，七包分别通过 1、17、5、30、48、8、9 例，合计 118/118，跳过 0。日志在 `F:\dev\cache\hlhaya_porta\006-final-{build,typecheck,test,L2}.log`。

正式入口「对话与谱系 → 协作任务」完成新版接收、按角色重跑、交付 SHA 查询、托盘及宿主重启。未仲裁上游 POST 0。界面执行位越权返回 OWNER_ROLE_DENIED，两树目标文件均无改动。旧版交付始终显示初始版本。新版双边一致并通过独立检查后认可，两边各有可查看的真实 Git 补丁。回环上游总 POST 7，主任务已花 6、冻结 0。窗口测试逐次核对本批 PID 已退出。

补充审查覆盖撤权后冻结额度跨重启可核销、重复核销拒绝、普通返工出站正文排除上一版文件与意见、显式选定交付后才外发，以及同一子任务两次历史提交均可查回且拒绝无关 SHA。Core 全包 48/48。正式窗口和独立审查日志分别是 `006-desktop-team.log` 与 `006-core-audit-suite.log`。

## 005 合流 · Stage 0

`4960ab8` 合入两边精确提交。正式 Windows Electron 实绘的夜间背景为 rgb(0,0,0)，日间纸色为 rgb(245,242,233)。实按 Ctrl+K 前往中转并返回对话，在协作输入框打开命令条后按 Esc，原草稿保留。定向三次启动记录的 27 个 PID 均退出，根测试记录的 47 个桌面进程 PID 收尾复查存活 0。

根构建、类型检查与测试退出 0。28 份测试文件共 102/102，跳过 0，包含主题命令面板与 005 全部用例。L2 通过 9 项，告警 0，失败 0。日志在 `F:\dev\cache\hlhaya_porta\006-stage0-{build,typecheck,test,L2}.log` 和 `stage0-desktop-theme.log`。

## Phase 1 主仓收口 · 2026-12-03

主仓在 `main@99d92e3` 且工作树干净时执行快进，004 落点为 `02e380f`。现场已有仅修改总设计第 5 节的路线图提交 `7c00f61`，核对三项冻结条款后快进接收。项目绑定的 AOCI 对 72 个增量候选分三批核对源码，最终 190 个受管文件对应 190 个条目，规模不匹配 0；另外核对代码卷中的文件引用均存在。`verify` 和 `check` 返回 0。索引单独提交 `20a8266`。结果留在 `F:\dev\cache\hlhaya_porta\005-main-{verify,check}.json`。

## 005 · 原生协作的实机和故障证据

验收入口为正式 Windows Electron「对话与谱系 → 协作任务」。使用临时 Git 仓、真实 SQLite 和固定 TypeScript 检查；文本、图像、视频上游均为本机监听。新增协作模块使用 Porta 源码及项目自身夹具，构建与启动配置无需外部协作工具。原 004 文件面板的既有许可继续生效。

| 操作和反例 | 观测结果 |
| --- | --- |
| 批准代码任务，关窗到托盘，检查失败后打开工作台返工 | 第一次 TypeScript 检查非零，返工授权列出原文件及哈希。第二次写模型收到匹配版本的原文、哈希和退回原因，检查退出 0。独立复核只收到获准的检查摘要，未收到文件哨兵和工具。执行两次、复核一次，共计 3 次。 |
| 派 A 生成一张 PNG，B 用首帧生成 5 秒视频 | 两个不同的回环接收端各收到一个 POST。B 记录源作业、角色、字节数及实算 SHA。撤掉首帧授权后，A 为 1，B 为 0。把已有视频指定为首帧、替换图片字节或换成旧来源作业均在出网前拒绝。备用 C 在这组桌面场景始终为 0。 |
| B 受理后丢弃回执，退出并重新启动桌面 | 界面显示一次冻结额度，重启按原幂等键查询。查明完成后 held=0、spent=2，同一张 B 单的提交计数始终为 1。另测旧版回执在改版和重启后只结算旧尝试。 |
| 模拟首次授权超额、内部审计写失败、撤权、错目标、额外材料及越级派发 | 本地拒绝的请求命中模拟上游 0 次。两个 SQLite 连接在不同工作线程同时争夺最后一次配额，实际 POST 合计 1。未知单按上界核销一次，重新派发需重新授权。点名渠道遇 429、503 或熔断未进入全局备用队列。 |
| 在派单意图提交后、执行器登记后分别强制终止 Core | 两个断点重启均保留原键及一次预留，重复 start 的上游 POST 为 0。检查旧实例 PID、父 PID、启动记录与工作区身份。另测 A 完成且 B 尚未启动时中断，重启先暂停，用户显式继续后 A、B 各一次。 |
| 更改交付 HEAD、暂存内容、未暂存内容、非忽略的未跟踪文件或契约字节 | 独立用例分别触发 stale。SQLite 保留原决定和绑定值。复核模型试图写文件或执行命令均无副作用。发布新版后，旧回执无法认可新版。 |
| 写入与交付提交间的并发修改 | 两条回归在旧产物均失败。修复后 2/2 通过。目标已被用户暂存时，原工作树、暂存 blob、HEAD 均保留；本轮提交后、快照前追加外部提交时，审计 SHA 仍指向本轮交付，复核模型收到 0 次调用。 |
| Windows 文件共享冲突 | 全仓回归曾出现手改仍在、模型提案未落盘，日志同时出现 fileChanges 的 WRITE_BUSY。独立实验分别复现了同一 prepared 意图的并发恢复和普通读句柄导致的 rename/EPERM。修复后正式文件面板验收通过，并发改盘的写请求返回 409 PREIMAGE_CONFLICT，保留外部字节。历史窗口日志不足以区分当次最先触发哪项。 |
| 正常产品入口与适用范围 | 直接启动媒体包 start:mock，实测 A 的 16×12 PNG、B 的 5 秒 AVI 和 Ctrl+C 后两个端口释放。用真实主仓 `20a8266` 的 relay.ts 计算契约指纹为 `2e146a2ae757b3ef1efdddfb446dbaa63f681c134e98396a2587fa446556ffdf`，主仓核查后仍干净。 |

另用独立进程在写入意图登记期间改盘。旧产物覆盖了外部字节，新产物返回 `PREIMAGE_CONFLICT` 并保留原样。Windows 读句柄共享冲突用真实系统调用与进程间信号控制先后，分别断言重试之前和发布之后的外部写入结果。对于绕过 Porta 锁的编辑器，最后一次哈希读取和系统替换之间仍有竞争窗口。

本机在用户及系统卸载登记、32 位卸载登记和命令搜索路径均未检出 DispatchDock，应用、包、脚本及依赖清单也未引用它。本轮在这台 Windows 工作机验收。

Node v24.22.1、pnpm 11.21.0、Electron 45.6.0。根构建、类型检查、测试均退出 0。27 个测试文件共 101/101，跳过与取消均为 0。按包为 contracts 1、relay-gateway 17、media-channels 5、capability-bus 24、core 41、desktop 7、web 6。能力包的 24 项按默认并发另跑四轮，96/96。L2 为 9 PASS、0 WARN、0 FAIL。188 个受查源码文件中最长 474 行。本轮根测试记录的 47 个桌面及子进程 PID 在结束后逐个复查，存活 0。005 正式窗口产出的代码交付为 `76d6fffcd1bf066e69a3923f31037bcf979822af`（临时验收仓提交），发送两次写模型、一次复核模型。

本机证据目录为 `F:\dev\cache\hlhaya_porta`。根命令使用 005-build.log、005-typecheck.log、005-test.log 和 005-L2.log。返工实际材料与窗口 PID 见 005-rework-window.log，两个 Git 竞争反例的红绿结果见 005-core-commit-before.log 与 005-core-commit-after.log。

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
