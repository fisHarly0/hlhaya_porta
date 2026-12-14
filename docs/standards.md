# 工程可读性与可维护性规范（Standards）

> 本文件是 `hlhaya_porta` 的硬工程标准。设计负责人与工程负责人均须遵守；靠目录硬边界、类型契约和静态检查守住可维护性，避免演变成几千行巨型单文件。

## 1. 模块依赖方向（单向不可逆）

```text
packages/contracts  (纯类型与接口契约，零业务依赖)
        ▲
        │
packages/relay-gateway | packages/media-channels | packages/capability-bus
        ▲
        │
  packages/core     (Headless Daemon，编排状态/SQLite/HTTP+SSE，禁止反向依赖 apps/*)
        ▲
        │ (HTTP / SSE 或受控的 Electron IPC)
apps/web (功能分区 Zones UI) ◄── apps/desktop (Electron 宿主壳 / DPAPI / 托盘)
```

- **显式入口铁律**：跨包只能从对方 `index.ts` 导入公共 API，禁止 `import ... from "../../packages/xxx/src/internal/..."`。
- **禁止循环依赖**：同层包之间不得互相 import；需要共用类型一律提升到 `packages/contracts`。

## 2. 功能分区（Zone / Feature Slice）硬边界

`apps/web/src/zones/` 下按业务区域物理隔离，每个功能区一个独立文件夹：

```text
apps/web/src/zones/<zone-id>/
├── index.ts          # 唯一对外出口：导出 ZoneManifest（id、标题、图标、入口组件）
├── components/       # 本分区私有组件（不导出给其他分区）
├── hooks/            # 本分区状态与数据钩子
├── api.ts            # 本分区对 Core Daemon 的请求封装
└── styles.css        # 本分区样式（带 .zone-<id> 作用域前缀，不污染全局）
```

- **分区间零直连**：例如 `chat` 禁止直接 import `studio` 内部文件。跨区协作（如“将生成图发送到视频区作为首帧”或“从对话路径跳转到 Git 存档区”）必须通过 `apps/web/src/shared/zone-bus.ts` 发送类型化的 `CrossZoneAction`。
- **新增功能区流程**：新建 `zones/<new-zone>/` → 实现 `ZoneManifest` → 在 `apps/web/src/zones/registry.ts` 注册一行即可上线，不改动其他分区代码。

## 3. 文件体积与函数复杂度红线

- **业务源码文件**：推荐 **≤ 500 行**，软警戒线 **800 行**（由 `repo-release-check.ps1 -MaxFileLines 800` 自动扫描），硬上限 **1,000 行**。当模块职责自然分离时，按“纯逻辑/算法（`*.logic.ts`）、数据适配（`*.adapter.ts`）、状态管理（`use*.ts`）、界面渲染（`*.tsx`）”拆分；禁止为了凑行数而把逻辑硬塞成单行，也禁止制造 5–15 行的无实质意义纯透传包装文件。
- **单个函数**：推荐不超过 **60 行**、嵌套不超过 **3 层**；优先早返回（early return），把复杂条件抽成语义化具名函数。
- **单向数据流**：不在 React 组件里直接写 `fetch`、拼装原始中转协议或操作磁盘；UI 只消费 `hooks` / `api.ts` 返回的规范契约数据。

## 4. 类型安全、命名与错误约定

- 全仓开启 TypeScript `strict: true`；边界输入（HTTP 请求体、外部中转响应、ComfyUI 响应、插件清单）使用 `unknown` + `zod` 校验收窄，禁止裸 `any` 渗透到核心逻辑。
- **命名约定**：
  - 目录与非组件文件：`kebab-case`（如 `failover-queue.ts`、`git-vault/`）
  - React 组件：`PascalCase`（如 `VersionTree.tsx`、`MediaJobCard.tsx`）
  - 类型与接口：`PascalCase`；常量：`UPPER_SNAKE_CASE`
- **统一错误信封**：所有 Daemon HTTP 接口与模块边界错误使用结构化对象 `{ code, message, retryable, hint? }`，严禁 `catch {}` 静默吞错。

## 5. 反造轮子原则（复用优先）

- 新增任何基础设施能力（流式解析、MCP、Git 操作、终端、Diff、Markdown、校验、队列）前，**先查 [reuse-registry.md](reuse-registry.md) 与成熟开源生态**，严禁重复手写已有成熟开源库（详见 `实际开发工作流.md` 第 2.2 节）。
- 凡直接移植或借鉴外部开源代码，必须在 [reuse-registry.md](reuse-registry.md) 登记来源路径、版本号/Commit 与许可证（MIT / Apache-2.0 等），并保留原作者版权声明。

## 6. 注释、测试与审查底线

- **注释写“为什么”**：重点解释不变量、异步竞态、中转站非标字段坑、为什么不能“顺手简化”；不写机械翻译语法的注释和文件头大横幅。
- **测试聚焦真实行为**：中转网关、媒体幂等提交、Git 写入保护、文件审批必须有针对边界与失败路径的真实测试；严禁写“mock 了被测对象本身然后断言 mock 被调过”的假测试。
- **改后自检**：提交前确认改动范围符合任务单、无超过 800 行软警戒/1,000 行硬上限的新增或修改源码文件、无纯透传冗余碎文件、无遗留调试日志和明文密钥。

## 7. 可复验的协作约定

- 接口先改 contracts 的公开类型，标明缺失值、兼容、失败与取消路径。Web 只依赖契约与受控客户端。宿主核对主窗口、参数和权限。核心层不能依赖 UI，新增依赖需记录来源、许可和维护成本。
- 变更围绕一个用户行为。超过 500 行就评估拆分，超过 800 行的变更在 PR 说明边界和缩减计划，超过 1,000 行由脚本阻断。保持排版可读。脚本识别直接导入，间接依赖和跨区行为仍需人工审查。
- 账号与计费变动须验证拒绝、断网、退出、迟到回调及旧数据。钱包、额度和实际扣费分开。持久化凭据走宿主，官方面板只用临时授权。不得从日志、历史或浏览器存储恢复授权。
- 按[贡献验收](../CONTRIBUTING.md)执行。UI 按[前端交接](frontend-handoff.md)保留证据，影响安装、迁移或依赖时还需验证旧版升级和回退。
