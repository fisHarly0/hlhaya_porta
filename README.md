# hlhaya_porta

直连个人中转站、一体化但高度模块化的个人全能桌面 AI 工作台（**Windows 2.0.0 旗舰版**）。

## Windows 2.0.0 快速开始

- **安装包与便携版**：运行 `hlhaya-porta-2.0.0-setup-x64.exe` 完成单用户离线安装，或直接启动 `portable\Porta.exe`。安装包内含 Electron 45.6.0、Node 运行时、MinGit 与 `porta.cmd` 命令行工具。
- **零配置即开即用**：默认采用暖白纸张色（`day`）与 `#06 Penrose Hex Gate` 品牌徽标（支持一键切换夜间磷光 `night` 及 `Ctrl+K` 全局命令面板）；自动探测本机 Codex / Ollama / 本地网关，支持 `Enter` 直接发送（`Shift+Enter` 换行）。
- **命令行工具（`porta` CLI）**：
  - `porta status` / `porta doctor`：查看本机守护进程活动态、版本、渠道与 Profile 摘要；
  - `porta switch [<client> <model|native> | profile <name> --yes]`：跨 Codex / Claude Code / Gemini CLI / OpenCode / Continue / Aider 六大客户端原子切换路由与命名快照；
  - `porta mcp-serve [--workspace <绝对路径>]`：向外部 Agent 客户端按授权工作区暴露受控 MCP 服务。

本机重新构建、安装、卸载与实机复验步骤见 [012 Windows 发布任务单](docs/specs/012-windows-release.md) 与 [024 旗舰 2.0 发布规格](docs/specs/024-perf-polish-and-v2-release.md)。

## 2.0.0 六大分区与旗舰能力矩阵

1. **对话与谱系工作台（`chat`）**：
   - 全文 FTS5 脱敏检索、会话置顶/重命名/两段式回收站、上下文压缩检查点、双栏分叉谱系对照；
   - `@file / @symbol / @git` 上下文速引、`/` 提示词模板、`propose_changeset` 多文件原子变更集与时间点回溯（Rewind）；
   - 四协议多模态识图（`Ctrl+V` 粘贴截图 / 拖拽 PNG·JPEG·WebP + 受控文档挂载）与零脚本 `<iframe sandbox="">` 产物预览舱；
   - 五阶段受控研发流水线（`规划拆解 → 工程改码 → 018 检查门禁 → 独立只读审查 → 汇总锁定 SHA`），以及 600+ 长会话窗口化渲染。
2. **Git 存档可视化（`git-vault`）与共享工作区（`WorkspaceDock`）**：
   - 分支版本树、单文件恢复预览、受控验证台（流式 ANSI 清洗、报错行芯片直跳源码、一键将失败摘要与源码选区送回对话修复）。
3. **图像与视频画室 2.0（`image-studio` / `video-studio`）**：
   - 云端与 ComfyUI 异步幂等任务、内置 Canvas 局部重绘蒙版画板、A/B 叠映对比检视、有序分镜故事板（文稿行漂移检测、首帧流转视频、血缘归档导出）。
4. **中转路由总控台（`relay-hub`）**：
   - 四协议（OpenAI Chat/Responses、Anthropic Messages、Gemini Native）主备故障转移与智能路由组、内置费率日预算硬熔断、配置包脱敏迁移、6 大外部 CLI 无损切换及双候选模型批量回归对比沙盒。
5. **扩展、记忆与本地混合知识库（`extensions`）**：
   - 5 类外部客户端一键复制挂载 `porta mcp-serve`、三层记忆与客户项目硬隔离（`clientProjectIsolated`）、基于文件 `sha256` 增量的 SQLite FTS5 BM25 + 可选向量混合检索知识库（RAG Vault）、定时只读巡检及零入站端口 DPAPI 受控远程通知审批桥。
6. **Windows 桌面超壳（`apps/desktop`）**：
   - 系统托盘实时状态、二级菜单秒切 CLI Profile、一键解除全部上游冷却、以及可一键展开至主工作台的轻量速问悬浮小窗（Quick Ask）。

## 仓库结构

```text
hlhaya_porta/
├── AGENTS.md                   # 工程规范与模块边界
├── VERSION                     # 当前发行版本号（2.0.0）
├── docs/
│   ├── design.md               # 产品与架构总设计
│   ├── handoff.md              # 逐阶段工程交接记录
│   ├── verification.md         # 逐阶段实机与密封回归证据
│   ├── reuse-registry.md       # 自有与开源资产许可证台账
│   └── specs/                  # 001–024 编号规格说明
├── packages/
│   ├── contracts/              # 共享 TypeScript 契约与脱敏工具
│   ├── relay-gateway/          # 四协议多模态网关、路由组、熔断与 Embedding
│   ├── media-channels/         # 生图与视频异步渠道驱动及 CAS 校验
│   ├── capability-bus/         # 受控文件/原子变更集、检查进程、Git、MCP 与 Skills
│   ├── core/                   # Headless Core Daemon（SQLite / 会话 / 知识库 / 流水线 / 远程桥）
│   └── cli/                    # porta CLI（status / doctor / switch / mcp-serve）
└── apps/
    ├── web/                    # React 六分区桌面与 Web 共享工作台 + 速问小窗
    └── desktop/                # Electron 桌面宿主壳（DPAPI 保险库、托盘超壳、NSIS 打包）
```
