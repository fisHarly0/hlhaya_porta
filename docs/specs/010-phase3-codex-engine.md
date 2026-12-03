# 010 · 官方 Codex app-server 受控执行引擎

默认会话使用 Porta 原生中转。用户在绑定目录的会话中显式选择 codex-app-server，界面先显示可用性、官方 CLI 版本、模型和费用来源；计费指纹随请求冻结，变化后需重新确认。批准的本机绝对路径启动 stdio 子进程，传入的工作目录限于已授权根目录。适配版本为实测的 0.153.4。

- 先 initialize / initialized，经 account/read（关闭刷新）与 config/read 核验计费来源。仅匹配会话、工作区和计费指纹的线程可 resume。禁止渲染层指定可执行文件、启动参数、路径和 RPC 方法。
- 开发会话在 thread/start 声明 workspace-write，实际 turn/start 使用只读起点以确保写入需要申请。文件提案核对根边界与前像，命令必须与宿主登记的检查命令匹配。拒绝、进入 Safe Mode、过期项和重复 RPC 回调均不能取得第二次执行许可。
- Send Now 将引导绑定 expectedTurnId。明确无活动回合时才在原回合正常结束后派下一轮。回执不明、主动停止、失败及重启时留存 held，禁止再次自动扣费。取消与彻底退出收回本次子进程；关闭窗口至托盘仍可运行。
- Windows 正式窗口使用本机可控 stdio 夹具验证允许和拒绝路径、重启/恢复和退出；另用 F 盘隔离 HOME 实际运行官方二进制，校验版本、协议握手、文本回包及实际命令审批。官方 0.153.4 在 Windows 将命令呈现为 PowerShell 包装串，仅允许与宿主登记的完整程序及参数匹配，批准回复固定为本次 accept。全部测试使用本地响应和自建目录。根 build/typecheck/test、L2 和 AOCI 各自留证。
