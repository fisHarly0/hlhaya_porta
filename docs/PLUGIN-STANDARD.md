# Porta 插件与扩展开发标准（v3.2.0）

> 本文档定义 `hlhaya_porta` 面向第三方开发者与社区贡献者的 **4 层已落盘扩展标准**、Zod 边界约束、安全红线与复制即用模板。所有规范均与仓库现行代码严格对齐。

---

## 扩展层级总览

| 层级 | 扩展形态 | 是否需要编译 Porta | 适用场景 | 现状（v3.2.0） |
| --- | --- | --- | --- | --- |
| **Tier 1** | **Workspace Skill（`SKILL.md`）** | 否（放入工作区即生效） | 流程规范、领域知识、代码审查清单、提示词技能 | **已完整支持** |
| **Tier 2** | **MCP 工具服务器（`2025-06-18`）** | 否（外部独立进程或本地/HTTPS 服务） | 数据库查询、工单、文档搜索、外部 API、自定义工具 | **已完整支持（宿主配置注册）** |
| **Tier 3** | **开放内容与配方包** | 否（界面直接导入） | 角色卡 V2/V3、世界书、ComfyUI 工作流配方、渠道预设 | **已完整支持** |
| **Tier 4** | **功能分区（Zone Slice PR）** | 是（开源 PR 合入） | 全新一级工作区与独立交互画布 | **已完整支持** |
| **Tier 5** | **动态插件包（`porta-plugin.json` + 沙盒 UI）** | 否 | 一键安装「MCP + Skill + 独立界面」三合一外部包 | **规划中（v3.3.0 路线图）** |

---

## Tier 1 · 工作区 Skill 插件（零代码即插即用）

Porta 的 `CapabilityBus` 会自动扫描已授权工作区内的 `.agents/skills/` 目录（实现见 `packages/capability-bus/src/index.ts`）。

### 目录结构与命名约束
```text
<授权工作区根目录>/
└── .agents/
    └── skills/
        └── <skill-name>/
            └── SKILL.md
```

- **目录名约束**：严格匹配 `/^[a-zA-Z0-9_.-]{1,80}$/`（禁止路径穿越与特殊控制字符）。
- **摘要提取规则**：Porta 自动读取 `SKILL.md` 前 16 行生成索引摘要；Agent 按关键词搜索命中后，再经 `read_skill` 懒加载正文（每次最多读取 200 行），不污染默认系统提示词。
- **治理边界**：
  - 用户可在「扩展与记忆」分区针对单个工作区独立开关某个 Skill；
  - 开启**安全模式（Safe Mode）**后，所有外部 Skill 与 MCP 工具会立即停用且禁止读取。

### 最小 `SKILL.md` 模板
```markdown
---
name: api-contract-check
description: 核对 REST API 变更是否破坏向下兼容与错误信封格式
---

# API 契约审查清单

## 触发条件
当修改路由处理器或返回数据结构时使用本技能。

## 审查步骤
1. 检查是否保留既有字段与类型，禁止删除或静默改名。
2. 确认错误响应遵循 `{ code, message, retryable }` 结构。
3. 核验是否补充了边界条件与非法输入测试。
```

---

## Tier 2 · MCP 工具插件（JSON-RPC 2.0 / `2025-06-18`）

Porta 内置标准 MCP 客户端（实现见 `packages/capability-bus/src/mcp-config.ts`、`mcp-client.ts`、`extension-runtime.ts`），所有 MCP 工具均采用 **按需懒加载（`loadingMode: 'deferred'`）**，避免将大量工具 Schema 一次性塞入上下文。

### 协议与硬约束（Zod 强校验）
- **协议版本**：`2025-06-18`（JSON-RPC 2.0），单条消息上限 **512 KiB**（`maxMessageBytes = 524288`）。
- **注册上限**：单宿主最多注册 **16** 个 MCP 服务器，且 `id` 全局唯一。
- **命名规则**：
  - 服务器 `id`：`/^[a-z][a-z0-9-]{0,19}$/`
  - 工具 `remoteName`：`/^[a-zA-Z0-9_-]{1,38}$/`
- **传输方式（二选一）**：
  1. `stdio`：`program` **必须为绝对路径**；`args` 最多 32 项、单项不超过 4096 字符。
  2. `http`：`endpoint` 仅允许 `https://` 或本机回环 `http://127.0.0.1` / `http://[::1]`；**禁止**携带 URL 用户名/密码、查询参数或 hash。
- **只读与写操作审批分层（核心安全不变量）**：
  - 只有在 `readOnlyTools`（最多 64 项）显式声明的工具可免人工审批直接只读执行；
  - **其余所有工具一律标记 `requiresApproval: true`**，触发前必须经用户在桌面端或受控远程审批桥显式确认。

### 宿主注册配置示例
```json
{
  "mcpServers": [
    {
      "id": "my-docs",
      "label": "团队文档检索",
      "transport": "stdio",
      "program": "C:\\Tools\\node\\node.exe",
      "args": ["C:\\Plugins\\my-docs-mcp\\server.mjs"],
      "enabled": true,
      "readOnlyTools": ["search_docs", "get_doc"]
    },
    {
      "id": "local-metrics",
      "label": "本机指标服务",
      "transport": "http",
      "endpoint": "http://127.0.0.1:4318/mcp",
      "enabled": false,
      "readOnlyTools": ["query_metrics"]
    }
  ]
}
```

### 反向挂载：将 Porta 自身作为 MCP Server
任何支持 MCP 的外部客户端（Claude Desktop / Cursor / Codex CLI / Claude Code / Gemini CLI）均可直接挂载 Porta 自身能力（详见 [docs/mcp-clients.md](mcp-clients.md)）：
```bash
porta mcp-serve --workspace "D:\your-project"
```

---

## Tier 3 · 开放内容、创作与渠道配方包

无需编写插件代码，直接遵循以下开放格式即可在 Porta 界面导入或共享：

1. **角色卡与世界书（纯聊 · 故事模式）**
   - 兼容 Character Card V2 / V3（`.json` 或 PNG `tEXt` 块 `ccv3` / `chara`）；
   - 兼容 World Info / Lorebook JSON（支持关键词触发、`maxDepth = 3` 防环递归、`@Depth N` 深度注入、安全正则防 ReDoS 与 Token 预算裁剪）。
2. **ComfyUI 工作流配方（创作工坊）**
   - 直接拖入由 ComfyUI 生成的含工作流元数据 PNG 或标准 Workflow JSON；
   - 自动经 `/object_info` 预检节点与模型参数合法性。
3. **自定义中转与模型渠道预设（中转路由）**
   - 兼容 OpenAI Chat / OpenAI Responses / Anthropic Messages / Google Gemini 四大标准协议；
   - 支持加密脱敏配置包导入导出（密钥仅经 Windows DPAPI 落盘，绝不写入配置包明文）。

---

## Tier 4 · 社区贡献功能分区（Zone Slice PR 标准）

如果你想向 `hlhaya_porta` 主仓库贡献新的核心工作区或能力，请遵守 [docs/standards.md](standards.md) 中的硬边界：

1. **契约先行（单向依赖）**：先在 `packages/contracts/src/` 新增公开 TypeScript 接口并在 `index.ts` 导出，禁止跨层或反向引用。
2. **物理隔离目录**：
   ```text
   apps/web/src/zones/<zone-id>/
   ├── index.ts          # 导出 ZoneManifest 与入口组件
   ├── components/       # 分区私有组件
   ├── hooks/            # 状态钩子
   └── *.css             # 使用 --term-* 语义令牌，自动适配书页/云白/终端黑夜
   ```
3. **跨区通信唯一通道**：禁止直接 `import` 其他分区文件，跨区联动一律通过 `apps/web/src/shared/zone-bus.ts` 派发类型化 `CrossZoneAction`。
4. **体积与门禁红线**：
   - 业务源码文件推荐 **≤ 500 行**，L2 门禁软上限 **≤ 800 行**，硬上限 **≤ 1,000 行**；
   - `preload.cjs` 窄桥禁止暴露原始 `ipcRenderer`、明文密钥或第二个匹配 `/plaza|token|bearer|^invoke$/i` 的键；
   - 严守 **MIT 许可证洁净室原则**：绝不拷贝 GPL / AGPL 项目源码或受限图形资源；借鉴交互理念须在 `docs/ACKNOWLEDGMENTS.md` 与 `AcknowledgmentsModal.tsx` 透明致谢。
5. **提交前必跑检查**：
   ```bash
   pnpm run typecheck
   node --test scripts/acceptance.test.mjs scripts/version.test.mjs
   ```

---

## 路线图：Tier 5 动态插件包规范（规划中 · v3.3.0）

当前 `v3.2.0` 尚未开放“用户一键安装外部带 UI 插件包”。规划中的 `v3.3.0` 将引入单文件清单 `porta-plugin.json`，把 Tier 1（Skill）+ Tier 2（MCP）+ 受限沙盒面板统一打包，并在安装前强制展示权限清单与 SHA-256 签名：

```json
{
  "schemaVersion": 1,
  "id": "org.example.sql-inspector",
  "name": "SQL Inspector",
  "version": "1.0.0",
  "license": "MIT",
  "minPortaVersion": "3.3.0",
  "permissions": ["mcp:read-only", "workspace:read"],
  "contributes": {
    "skills": ["./skills/sql-review/SKILL.md"],
    "mcpServers": ["./mcp/server.json"],
    "sandboxPanels": [{ "id": "schema-view", "title": "表结构视图", "entry": "./ui/index.html" }]
  }
}
```
