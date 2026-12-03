# 012　Windows 离线发布与诊断

目标版本为 `1.0.0`。交付物为 x64 独立目录、当前用户离线安装器、完整文件清单和 SHA-256。构建机从该工作树根运行 `pnpm build`，之后运行下列命令。首轮构建缺少固定输入时可加 `-Fetch`。所有输入都要通过脚本内锁定的 SHA-256，缓存齐备后可断网重建和安装。

```powershell
pwsh -NoProfile -File scripts/release-windows.ps1 -OutputRoot 'F:\dev\build\hlhaya_porta\release\brand-06'
pwsh -NoProfile -File scripts/release-verify.ps1 -ReleaseDir 'F:\dev\build\hlhaya_porta\release\brand-06\hlhaya-porta-1.0.0-win-x64'
```

## 安装与运行

发布目录内的 `portable\Porta.exe` 可直接启动。Electron 同时提供桌面和 Core 的 Node 运行时。Web、契约、Core、受控工具、CLI 和外部 JS 运行时依赖均物理复制。Git 操作使用 `resources\portable-git\cmd\git.exe`。当期 CLI 的 `porta.cmd` 从本目录启动内置运行时。用户选择的外部服务与工具按各自宿主配置使用。

交互式安装默认进入当前用户的 `LocalAppData\Programs\hlhaya-porta-<version>`，创建该版本的开始菜单项和 HKCU 卸载项。也可选择新的自定义目录完成独立安装，由目录中的 `Uninstall.exe` 卸载。自定义目录只在所选目录安装应用与卸载程序。安装和卸载均跳过开始菜单与应用注册。静默安装使用 `/S /D=<完整新目录>`，目标参数放在最后。安装器拒绝非空目录及路径上的重解析点。同版本重装需先正常退出并卸载。卸载按本次发布的固定清单移除文件，只移除空目录。用户资料在单独的 profile，正常卸载不触碰 SQLite、凭据或会话记录。

## 发布门禁

| 门禁 | 验收方法 |
| --- | --- |
| 独立运行 | 双击安装后的正式 EXE。基准脚本限制子进程 PATH 为 Windows 自带目录，清除 Node、pnpm 和 Electron 环境覆写，仅向本次进程提供新的 F 盘 profile |
| 程序完整性 | 顶层校验和覆盖安装器、EXE 和文件清单。对独立目录和新安装各检查一次文件 SHA-256 和字节数、额外文件、重解析点及硬链接。验证随包 Git 可初始化并读取临时仓库 |
| 品牌 | Win32 EXE 与安装器均嵌入 #06 P01 的七档 ICO，窗口使用同一图标。随包核对 P07、P12 两个七档备选 ICO，以及空闲、运行、待审批、回执待核对四种托盘图像 |
| 首屏 | 在从未创建过的资料目录上计时。由操作系统 UI Automation 实际调用「中转路由」，等 Windows 辅助功能树出现该页的「中转渠道凭据」。计时包括进程启动、建库、页面呈现与一次操作 |
| 托盘和退出 | 对本次进程的主窗口发关闭请求并观察其隐藏。每秒采一轮 Windows 进程树工作集，共五轮，报告中位数。向已由 Shell 注册、属于该 PID 的托盘图标发送右键通知，通过真实菜单点击「退出」。宿主正常退出且本次进程树残留 0 |
| 非破坏性 | 测试非空目录、重解析路径与重复安装拒绝。卸载后检查额外写入的用户文件及各冷启动 profile 中的数据库仍在 |
| 脱敏诊断 | 从扩展区「工作区健康」导出。核对健康摘要、迁移与路由组冷却。用已知哨兵检查管理口令牌、推理口 porta-gw-*、DPAPI 密文、消息正文和 API 密钥均未出现在诊断包及 CLI 输出中 |
| 端口权限 | 管理口与推理口监听不同的回环端口，推理令牌不能调用管理操作。随包 porta.cmd 使用隔离 profile 的 SID 握手运行 status，并核对进程退出和输出 |
| 全仓收口 | 使用同一正式变更运行根 build、typecheck、test、L2，独立提交 AOCI 索引后执行 verify/check。交接记录指向实际报告及相应 Git 提交 |

默认取三次新 profile，报告每次的首屏毫秒数、五次进程树工作集、PID、退出码和安装器 SHA。工作集是 Windows 各进程 `WorkingSetSize` 的和，跨进程共享页可能重复计入。此处的冷启动指退出全部产品进程后的首次建库启动，保留 Windows 系统文件缓存。验收报告置于 `F:\dev\cache\hlhaya_porta\release-benchmarks`。既有发布目录受到覆盖保护，需要复测构建时使用新的 `-OutputRoot`。

## 固定来源与分发资料

Electron、NSIS、rcedit、MinGit 的官方来源、版本、输入摘要均写在 `scripts/release-windows.ps1`。随包保留 Electron LICENSE、Chromium LICENSES、MinGit 原始许可证目录和组件版本清单、Git for Windows 对应版本 Git 源码归档、React 依赖许可证与项目声明。本地 1.0.0 验收包为未签名构建。对外分发前应确认签名身份以及各个 MinGit 组件的对应源码分发渠道。本轮发布授权限于本地验收。

## Windows 1.0.0 本地实测

独立目录位于 `F:\dev\build\hlhaya_porta\release\hlhaya-porta-1.0.0-win-x64\portable`。1,433 个载荷文件逐个与清单比对，加上清单共 523,534,972 字节。安装器 `hlhaya-porta-1.0.0-setup-x64.exe` 为 163,709,110 字节，其 SHA-256 为 `ade183a42e9876a019ae9afa61cfd4235d51b779211aae1a2d1b6135f69707fc`。`Porta.exe` 与安装器的 Authenticode 状态均为 `NotSigned`，两者各自嵌入 7 档产品图标。

| 新 profile | 首屏并成功点击中转路由 | 托盘工作集五次采样中位数 | 托盘退出后的本次进程树 |
| --- | ---: | ---: | --- |
| 1 | 4,124 ms | 478.3 MiB | 5 个进程均已退出 |
| 2 | 2,839 ms | 478.2 MiB | 5 个进程均已退出 |
| 3 | 2,852 ms | 481.3 MiB | 5 个进程均已退出 |

三次均从安装后的 `Porta.exe` 启动，系统 PATH 仅含 Windows 自带目录。每轮随包 `porta.cmd --help` 和 `porta.cmd status` 均正常退出，状态为空闲。安装脚本拒绝非空目录、重解析目标和重复安装。正式卸载移除了应用并保留自建文件和三份 profile 数据库。对照默认开始菜单项、两个注册表视图以及默认资料目录的记录，验证自定义路径安装及卸载均未改动它们。

首次样本的管理口为 63864，推理口为 63863。来自隔离客户端文件的推理令牌访问管理口返回 403，管理令牌访问推理口返回 401。有效推理令牌读取本地模型目录返回 200。诊断记录版本为 1.0.0，SQLite schema 为 1，诊断和 CLI 输出均通过凭据检查。全程生成请求为 0。

安装、卸载、七档图标、各轮工作集和 PID 明细保存在 `F:\dev\cache\hlhaya_porta\release-benchmarks\report-c826e2af7649452c9c3685ed5a0260aa\verification.json`，独立目录逐文件核验位于 `F:\dev\cache\hlhaya_porta\012-portable-audit.json`。
