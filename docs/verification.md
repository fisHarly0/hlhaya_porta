# 验证记录（Verification Log）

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
