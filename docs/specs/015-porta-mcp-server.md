# 015 · 将 Porta 挂载为本机 MCP 服务

从已对齐的 014 主线创建独立工作树。本阶段补全 CLI 的标准输入输出服务、Core 工作区授权和扩展区的客户端配置入口，使用冻结官方 SDK。测试使用 F 盘沙盒、隔离 CLI 配置和真实回环 Core。

## 服务与权限

- `porta mcp-serve [--workspace <absolute-path>]` 复用 CLI 的所有者专用握手文件验证。标准输出仅用于 MCP JSON-RPC。关闭输入、取消请求、Core 重启均应及时退出或给出明确错误。远端工具参数不能注册工作区、接收发现文件路径或控制请求 URL。
- 工作区参数须与 Core 已登记的工作区身份一致。通过 Core 在每次调用时核对根身份；拒绝仅凭字符串前缀、链接替换、跨树会话 ID 或工具入参切换工作区。无工作区时仅开放全局摘要及 Profile 操作。
- 严格验证十项工具。overview 展示 SQLite 状态、渠道健康、冷却和日预算以及 CLI 模式；list/apply_profile 共用现行预览、冲突检测与确认；memory_search/write 复用 008 的客户隔离策略与登记约束；git_saves、file_ledger、workspace_aoci、schedules_pending 及 session_summaries 仅呈现当前授权工作区的有限行数与必要字段。摘要和日志应排除管理令牌、渠道密钥、宿主路径、原始提示及其他会话正文。
- Profile 应用分为预览与单次确认，确认绑定同一个客户端服务进程签发的预览与原配置 SHA；命名快照与当前文件外部变化须触发拒绝。记忆写入须显式提供内容和分类；客户上下文不能写或检索 global-user。
- 官方 SDK 的 stdio 入口在构建时单独打包，裸 Node 可启动；实记录入打包的包版本、许可证与相对路径依赖清单。HTTP/浏览器协议与本阶段无关，使用未绑定真实用户配置的离线客户端验证。

## 正式窗口与验收

扩展与记忆的能力区以紧凑按钮打开配置弹窗，为 Antigravity、Claude Desktop、Codex CLI、Cursor 与 OpenCode 生成各自可解析的 JSON/TOML。复制走受控页面/桌面能力，片段只含启动命令、参数与显式工作区，无秘密。Windows 安装目录含空格及工作树路径转义纳入回归。

通过官方 SDK Client 拉起真实 CLI 子进程，逐项调用工具，覆盖个人/客户仓隔离、未授权根、路径替换、同仓及跨仓会话、密钥脱敏、Profile 当前文件变化、EOF 退出以及无污染 stdout；在正式 Electron 窗口复制并重新解析实际片段。执行根 build/typecheck/test、全 Web impeccable、单文件不超 500 行、L2 与本次进程退出检查，随后快进并独立对齐分卷 AOCI。
