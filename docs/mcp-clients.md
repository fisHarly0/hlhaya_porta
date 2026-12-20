# 将 Porta 接入本机 MCP 客户端

在 Porta 打开「扩展与记忆 → 能力与 Skills → 挂载 Porta」，选择客户端并复制配置。把 `porta` 服务项合并到现有配置，保留其他服务和设置。重载客户端后，在工具列表中找到 `porta_overview` 并调用一次，确认能连到正在运行的本机 Porta。

默认范围包含全局概览及 Profile 列表和应用。Profile 应用会修改已接管的客户端配置，须先预览再确认。需要查询项目历史、巡检或使用项目记忆时，在扩展页选中已授权工作区的会话，并在弹窗勾选「绑定当前工作区」。勾选后目录会以独立的 `--workspace` 参数写进客户端配置，之后的工具调用仍由 Core 验证当前授权。

## 配置位置与格式

| 客户端 | 将配置合并到哪里 | 本地服务的字段 |
| --- | --- | --- |
| Antigravity | 在侧栏选择 MCP Servers → Manage MCP Servers → View raw config，编辑打开的 `mcp_config.json`。[官方配置说明](https://antigravity.google/docs/mcp) | `mcpServers.porta` 下写 `command`、`args` 和可选 `env` |
| Claude Desktop | 设置 → Developer → Edit Config。Windows 通常位于 `%APPDATA%\Claude\claude_desktop_config.json`，保存后完全退出再打开。[MCP 官方接入说明](https://modelcontextprotocol.io/docs/develop/connect-local-servers) | `mcpServers.porta` 下写 `command`、`args` 和可选 `env` |
| Codex CLI | 合并到当前 Codex 配置目录内的 `config.toml`，默认是 `~/.codex/config.toml`。可运行 `codex mcp list` 核对登记项。[官方文档](https://developers.openai.com/codex/mcp/) · [配置 Schema 源码](https://github.com/openai/codex/blob/0a2eb4696c26ac33204bcd255721ab30220a4774/codex-rs/core/config.schema.json) | TOML 表 `[mcp_servers.porta]`，可选环境单列在 `[mcp_servers.porta.env]` |
| Cursor | 当前项目的 `.cursor/mcp.json`，或使用用户级 `~/.cursor/mcp.json`。保存后在 MCP 设置查看服务状态。[Cursor 官方指南](https://cursor.com/guides/coding-agent-mcp) | `mcpServers.porta` 下写 `command`、`args` 和可选 `env` |
| OpenCode 2 | 合并到当前项目的 `opencode.json` 或 `opencode.jsonc`，用 `opencode mcp list` 核对。1.x 的旧格式把服务名直接放在 `mcp` 下。[官方文档](https://opencode.ai/docs/mcp-servers) · [配置 Schema](https://opencode.ai/config.json) | `mcp.servers.porta.type` 为 `local`，`command` 数组依次包含程序与参数，可选环境字段叫 `environment` |

## 启动示例

以下示例使用已安装且可从客户端 PATH 启动的 `porta`。在桌面端复制时，片段包含本次安装的可执行文件与 CLI 入口的绝对路径，并设置 `ELECTRON_RUN_AS_NODE=1`。保留界面生成的独立参数，安装路径含空格时也无需手动添加外层引号。浏览器无法探测客户端的 PATH，复制前需确认本机已安装 Porta CLI。

Antigravity、Claude Desktop 和 Cursor 的 JSON 可使用同一结构。

```json
{
  "mcpServers": {
    "porta": {
      "command": "porta",
      "args": ["mcp-serve"]
    }
  }
}
```

以下 Codex CLI 示例绑定一个已在 Porta 授权的项目目录。

```toml
[mcp_servers.porta]
command = "porta"
args = ["mcp-serve", "--workspace", "./workspace/worktree A"]
```

OpenCode 2 将程序和参数放入同一个数组。

```json
{
  "mcp": {
    "servers": {
      "porta": { "type": "local", "command": ["porta", "mcp-serve"] }
    }
  }
}
```
