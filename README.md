# hlhaya_porta

[贡献与验收](CONTRIBUTING.md) · [工程标准](docs/standards.md) · [插件开发标准](docs/PLUGIN-STANDARD.md) · [界面交接](docs/frontend-handoff.md)

面向个人的桌面对话、蜂巢多 Agent 协同、视觉创作与工程工作台。当前正式版本 **v3.2.0**（Windows x64 离线安装包与便携版）。

从左侧时钟或 `Ctrl+K` 打开[个人记录](docs/specs/045-personal.md)与官方模型广场，查看本机活动、90 天用量热力图或按计费分组进行 SSE 实时流式对话。

## Windows 3.2.0 快速开始

- **安装包与便携版**：运行 `hlhaya-porta-3.2.0-setup-x64.exe` 完成单用户离线安装，或直接启动 `portable\Porta.exe`。安装包内含 Electron 45.6.0、Node 运行时、MinGit、LGPL-2.1+ FFmpeg/FFprobe 与 `porta.cmd` 命令行工具，并内置双源 SHA-256 自动更新检查（主源 `api.hlhaya.cn` + 备源 GitHub Releases）。
- **三态极简主题与圆心昼夜过渡**：日间「温润书页」与夜间「现代云白」默认跟随系统，「终端黑夜」仅在手动开启时激活；支持按钮圆心 ViewTransition 昼夜扩散过渡、`Ctrl+K` 全局命令面板、自动探测本机 Codex / Ollama / 本地网关与 `Enter` 直接发送。
- **命令行工具（`porta` CLI）**：
  - `porta status` / `porta doctor`：查看本机守护进程活动态、版本、渠道与 Profile 摘要；
  - `porta switch [<client> <model|native> | profile <name> --yes]`：跨 Codex / Claude Code / Gemini CLI / OpenCode / Continue / Aider 六大客户端原子切换路由与命名快照；
  - `porta mcp-serve [--workspace <绝对路径>]`：向外部 Agent 客户端按授权工作区暴露受控 MCP 服务（含 `porta_canvas_read / apply` 无限画布协同）。
- **第三方扩展与插件开发**：详见 [插件开发标准（PLUGIN-STANDARD.md）](docs/PLUGIN-STANDARD.md)，完整覆盖工作区 `SKILL.md`、MCP `2025-06-18` 工具服务器、开放内容配方包与社区 Zone PR 规范。

本机重新构建、安装、卸载与实机复验步骤见 [012 Windows 发布任务单](docs/specs/012-windows-release.md) 与 [031 旗舰 3.0 封版规格](docs/specs/031-multi-model-arena-lorebook-pro-and-v3-release.md)。

## 3.2.0 五大主工作区与原生融合能力矩阵

1. **对话与谱系工作台（`chat` · 工程 / 蜂巢协同 / 纯聊故事三模）**：
   - **Porta Hex Hive（MIT 洁净室多 Agent 六角蜂巢协同）**：原创 SVG 六角席位盘（悬停即时检视 TTFT 与成本），支持**独立思考汇总**（多席位并发推演、本轮互不可见防从众 + 汇总官综合裁决）与**分工任务板**（任务认领、指派席位执行与取消收敛）；
   - 一问多模同屏竞技场（`2–3` 路模型并行流式竞速、择优采纳主线回复、候选平行分支归档与分叉）；
   - 纯聊故事模式与高阶世界书（`maxDepth=3` 防环递归、防 ReDoS 安全正则、`@Depth N` 楼层注入、优先级预算裁剪、气泡仅显示正则，原生兼容 Character Card V2/V3）；
   - 工作区 `DESIGN.md` 品牌契约自动注入、HTML/SVG `Tweaks` 零 Token 实时滑杆微调固化、断网离屏 `HyperFrames` 合成 `MP4-as-chip` 动效芯片；
   - 全文 FTS5 脱敏检索、上下文压缩、双栏分叉对比、`@file / @symbol / @git` 速引、多文件原子变更集与五阶段研发流水线。
2. **统一创作工坊（`studio` · 快创画廊 / 无限画布 / 分镜时间线）**：
   - 云端与 ComfyUI 公开协议引擎（PNG 工作流反解、`/object_info` 预检、8 字节潜空间实时预览、视频模型参数合法吸附）；
   - 全局跨区弹簧拖放与系统原生文件拖出、`@图N` 内联提及、涂鸦引导批注、四角连通域抠图与宫格切图；
   - 原生无限画布（13 类前后端与 MCP 共享语义操作、拉线松手径向派生节点、100 步撤销重做）；
   - 跨区单真源角色/场景库、`@角色` 全能多图参考编译、视频 `-sseof` 尾帧续接下一镜及内置 LGPL FFmpeg 三轨离线合片导出 MP4/SRT。
3. **Git 存档可视化（`git-vault`）与共享工作区（`WorkspaceDock`）**：
   - 分支版本树、工作区文件逐块（Per-Hunk）差异审阅与带上下文漂移保护的单 Hunk 精确退回、受控验证台及报错芯片一键送回对话修复。
4. **中转路由总控台（`relay-hub`）**：
   - 顶部 90 天调用与 Prompt 缓存省钱热力看板（`CacheSavingsHeatmap`）、四协议主备故障转移与智能路由组、日预算硬熔断、6 大外部 CLI 无损切换及批量回归对比。
5. **扩展、记忆、本地混合知识库与桌面超壳（`extensions` & `apps/desktop`）**：
   - 5 类外部客户端一键复制挂载 `porta mcp-serve`、客户项目记忆硬隔离、SQLite FTS5 BM25 + 向量混合检索知识库、托盘秒切 Profile、速问悬浮小窗与零入站端口 DPAPI 远程审批桥。

## 仓库结构

```text
hlhaya_porta/
├── AGENTS.md                   # 工程规范与模块边界
├── VERSION                     # 当前工作版本，按 versions.json 同步
├── THIRD_PARTY_NOTICES.md      # 开源许可证全文与净室启发声明
├── docs/
│   ├── ACKNOWLEDGMENTS.md      # 分层开源致谢与设计灵感名录
│   ├── design.md               # 产品与架构总设计
│   ├── handoff.md              # 逐阶段工程交接记录
│   ├── verification.md         # 逐阶段实机与密封回归证据
│   ├── reuse-registry.md       # 自有与开源资产许可证台账
│   └── specs/                  # 001–031 编号规格说明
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
