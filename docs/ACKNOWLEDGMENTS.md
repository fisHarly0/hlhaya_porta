# 开源致谢与设计灵感名录（Acknowledgments & Inspirations）

`hlhaya_porta`（Porta）秉持 **“不重复造低价值轮子，取成熟开源之精华、去繁冗耦合之糟粕，并诚实透明致谢每一份来源”** 的工程理念。

凡在本项目中直接移植源码、兼容开放数据格式，或借鉴交互范式与架构思路的项目，均按下列三类层级在本文档与应用内「开源致谢与设计灵感名录」面板中永久署名。源码级移植的完整版权声明与许可证原文同步维护于仓库根目录 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) 及 [docs/reuse-registry.md](reuse-registry.md)。

---

## 一、自有前置项目资产（直接分层移植）

| 项目 | 作者 / 许可证 | 吸收精华 | 去芜存菁改造 |
| :--- | :--- | :--- | :--- |
| **gitviz** | Harly · MIT | 存档树式提交 DAG 布局投影、连续线性节点折叠与画布视口平移缩放 | 剥离旧版紧耦合数据结构，适配六分区只读优先与 Worktree 隔离操作流 |
| **local-agent-workbench** | Harly · MIT | Windows 逐段 `lstat/realpath` 路径核验、文件前像 SHA-256 审批门、Electron `safeStorage` (DPAPI) 窄桥隔离 | 解耦单包脚本与主进程强绑定，抽离 `CredentialResolver` 支持 Core Daemon 独立运行 |

---

## 二、源码移植与开放协议底座（严格保留许可证声明）

| 项目 | 作者 / 许可证 | 吸收精华 | 去芜存菁改造 |
| :--- | :--- | :--- | :--- |
| **yetone/magpie** | yetone · MIT | 供应商预设库、前缀缓存会话亲和、四类冷却退避，以及多款本机 CLI 配置文件（JSON/JSONC/TOML/ENV）局部无损改写与备份恢复 | 仅对接合规官方 API 与自建公开协议网关，不纳入非授权逆向接口 |
| **cc-switch** | farion1231 & Contributors · MIT | 首字前（`output_started` 前）主备切站、半开探测名额精确归还、内联 `<think>` 流式拆包、跨站私有密文剥离与外部 CLI 会话导入 | 将一刀切拒绝浏览器请求的守卫改为显式 `allowedOrigins` 白名单 + 预检校验，打通桌面与本地 Web 体验 |
| **Rice-dog/code-codex** | Code-Codex Contributors · MIT | 文件树模型、模糊筛选、多页签预览与未保存草稿状态管理（用于右侧 `workspace-dock`） | 裁剪重型编辑器外壳，收敛为按需展开的轻量编码侧舱 |
| **ModelContextProtocol SDK** | Anthropic & Contributors · MIT | 官方 MCP stdio / HTTP 握手、工具发现与结构化调用底座 | 结合 Porta 工作区授权边界，按绑定态动态收放可见工具集并支持 `deferred` 按需装载省 Token |
| **Vercel AI SDK (`ai`)** | Vercel · Apache-2.0 | OpenAI Responses / Chat、Anthropic Messages、Gemini Native 四协议流式底座 | 强制设置底层 `maxRetries: 0`，杜绝与网关外层故障转移重试叠加造成双倍计费 |
| **nexu-io/open-design** | Open Design Contributors · Apache-2.0 | 视频模型家族（Seedance / Wan / Veo / Kling / Sora）分辨率、时长与画幅合法枚举防呆吸附纯函数 | 补充 Kling 家族规则与字符串秒数纠偏，并生成可读 `snappedParamsNote` 计入资产配方血缘 |
| **CookSleep/gpt_image_playground** | CookSleep · MIT | `CustomProviderDefinition` 声明式点路径 JSON 响应提取、`@图N` 隐形边界内联提及与光标换算、涂鸦引导箭头与百分比坐标批注钉 | 强制叠加私网/链路本地 SSRF 阻断守卫与 CAS 图像真实魔数核验，融合进统一无框悬浮创作舱 |
| **basketikun/infinite-canvas** | basketikun · MIT | 统一创作工坊三态演进组织、资产比例自适应缩放与画布空间编排架构 | 摒弃多处重复状态树，统一沉淀至 Core SQLite 与 `StudioCas` 确定性血缘存储 |
| **CodeMirror 6 (`codemirror/dev`)** | Marijn Haverbeke & Contributors · MIT | `@codemirror/state/view/commands/language/search` 与增量语言解析，为右侧工作区提供语法高亮、代码折叠、多光标与 `Ctrl+F/H` 搜索替换 | 全部语法解析按扩展名动态 `import()` 懒拆包，深度绑定 Porta 日夜/终端 CSS 变量与前像冲突锁，零首屏冗余开销 |

---

## 三、产品能力对标、开放格式兼容与思路启发（零强传染源码拷贝）

> [!IMPORTANT]
> 对于采用 `AGPL` / `GPL` 等传染性许可证的优秀社区项目，Porta **严禁拷贝其任何源代码**，仅兼容公开用户数据文件规范（如角色卡 JSON/PNG `tEXt`）或在完全独立实现的前提下致敬其优秀交互思路。

| 项目 / 社区 | 许可证与边界 | 吸收精华（取其精华） | 规避包袱（去其糟粕） |
| :--- | :--- | :--- | :--- |
| **cccodroid** | Apache-2.0（思路启发） | 同会话串行锁、客户端幂等提交号、生成中途排队插话（`Send Now` / `Held` 挂起保护）与按消息序号确定性分叉 | 不依赖特定 CLI 子进程标准输入强注入，基于通用模型调用边界与本仓快照账本原生实现 |
| **SillyTavern 社区规范** | 仅兼容开放数据规范（零源码拷贝） | 原生读写 Character Card V2/V3（`.png` `chara`/`ccv3` 块与 `.json`）、World Info 关键词世界书、多开场白切换与预设槽位顺序组装 | 摒弃数百项堆叠开关的复杂旧式面板，化繁为简为右侧极简设定抽屉；严守安全红线，绝不内置或抓取越狱破甲提示词 |
| **Cherry Studio & AnythingLLM** | Apache-2.0 / MIT（交互与产品形态启发） | 一问多模同屏流式竞速择优采纳（Arena）、项目级隔离本地知识库（RAG）一键挂载、全局托盘速问小窗与制品沙盒预览 | 拒绝臃肿嵌套多栏边框与遥测外发，复用会话谱系树并保持无框羽量级卡片与纯本地 SQLite FTS5 |
| **hermes-agent & claude-mem** | MIT（数据分层启发） | 用户长期偏好、项目工作笔记与跨会话压缩锚点三层显式记忆模型，支持人工审阅与纠错 | 零 Python 旁路进程依赖，严格执行接单/客户工作区记忆零串仓物理隔离 |
| **One-API / New-API / sub2api-cost-console / CodexBar** | MIT（可观测性与省钱热力启发） | 逐尝试请求耗时/TTFT 流水、90 天 Prompt 缓存命中省钱热力日历（`savedUsd`）与日/月预算预警熔断 | 剥离多租户商业化后台与充值商城等服务端重资产，聚焦个人与小团队桌面高频观测 |
| **GitNexus / repowise** | 开源代码图谱思路启发 | 变更影响面定位、源码符号/路径一键跳转与结构化架构上下文注入 | 结合本机 `AOCI` 索引按需查询，不在渲染进程常驻高内存全量 AST 图数据库 |
| **NovelAIPromptStudio** | 开源创作工具启发 | 生图/视频配方血缘记录、局部重绘蒙版、AB 滑块对照与分镜故事板串联 | 不耦合单一闭源生图后端，统一抽象云端 API 与本地参数化工作流通道 |
| **ComfyUI 公开协议 & comfystudio** | 公开协议净室实现 / MIT（预检思路） | 支持 PNG `tEXt` 工作流反解、`/object_info` 缺失节点与模型预检、参考图/蒙版上传、`/ws` 8 字节潜空间实时预览解码及 `/free` 显存卸载 | 零拷贝上游 GPL 源码；预览帧仅走 `<= 4fps` 内存 SSE 绝不污染 SQLite/CAS 磁盘 |
| **FrameRonin** | 净室像素工具交互启发（零源码拷贝） | 纯前端四角 BFS 连通域容差羽化去背景抠图与 `2×2 / 3×3` 表情包/序列帧宫格一键切分 | 零外部重依赖纯 TypeScript/Canvas 独立实现，切分产物自动继承父资产确定性血缘折叠进版本胶片条 |
| **Canvas-Chat, FreeCanvas & InvokeAI** | MIT / Apache-2.0（净室交互启发） | 对话附件与生成资产跨区自由拖放、无限画布松手径向派生下游生成卡与前后端/MCP 共享操作语义 | 结合左轨 380ms 弹簧进度环、Electron 原生 `startDrag` 文件拖出与 SQLite 乐观锁修订版本，零黑盒状态污染 |
| **FFmpeg Project, LocalMiniDrama, OpenCut & Pixelle-Video** | LGPL-2.1+（独立进程动态链接） / MIT / Apache-2.0（思路启发） | 内置 SHA-256 锁定 LGPL `ffmpeg.exe` + `ffprobe.exe` 离线合片、`-sseof` 尾帧提取续接下一镜、`@角色/@场景` 多图参考编译、配音字幕自动化合片与极简三轨时间线 | 严禁开启 GPL/nonfree 编译项，全程经 `execFile` 独立子进程调用并随包附带对应提交源码归档包 |
| **open-design & HyperFrames** | Apache-2.0（思路与协议启发） | 工作区 `DESIGN.md` 品牌令牌自动感知注入、`Tweaks` 免重跑零 Token 滑杆微调固化，以及确定性逐帧寻位合成 `MP4-as-chip` 动效卡片 | 预览严守 `sandbox="allow-scripts"` 不透明 `null` 源，离屏捕获使用独立断网分区 100% 拦截外部请求防 SSRF |
| **Impeccable & cool-retro-term** | MIT / 视觉致敬 | Impeccable 反 AI 模板化极简设计准则（日间「温润书页」与夜间「现代云白」跟随系统），以及手动「终端黑夜」模式的柔和磷光致敬 | 日常默认跟随系统温润护眼，绝不把高眩光扫描线强加给普通阅读；「终端黑夜」仅在用户显式手动开启时激活 |
| **ECMA-376 / PDF 1.7 & Readability / Turndown 公开规范与算法启发** | 开放标准 / MIT 启发（净室纯 TS 实现，零外部运行时依赖） | OOXML（DOCX/XLSX/PPTX）ZIP 包结构与共享字符串读取、PDF 1.7 `FlateDecode` / `ToUnicode` CMap 提取及线性无回溯 HTML 结构化转 Markdown 思路 | 拒绝引入体积庞大且携带间接漏洞面的第三方文档解析/DOM 爬虫依赖树，全程纯 TypeScript + Node 24 内置 `node:zlib` 独立编写并强化 ZIP 炸弹与 SSRF 纵深拦截 |
| **ccch1mneyyy/dsh-Go** | AGPL-3.0（仅交互理念启发，严守零源码与零资源拷贝） | 多 Agent 六角蜂巢席位盘视觉隐喻、平行独立思考防从众后由汇总官综合裁决（Anti-Groupthink）及共享分工任务板协同思路 | 严守 MIT 许可证洁净室开发红线（零拷贝任何上游 Go/前端/图形源码），完全基于 Porta 自有 `RelayGateway`、SQLite 持久化与 `HEX_GATE` 几何语言原创实现 |

---

## 四、后续吸收登记准则

每当后续阶段继续吸收市面成熟开源产品的新能力时，同步执行三步：
1. **先判别精华与糟粕**：明确解决什么真实痛点、复用了什么协议或思路、主动舍弃了哪些臃肿设计；
2. **严守许可证与安全边界**：源码移植必核对 `MIT / Apache-2.0 / BSD` 兼容性并写入 `THIRD_PARTY_NOTICES.md`；`GPL / AGPL` 项目仅限阅读公开协议文档或数据 Schema 独立重写；
3. **双端同步致谢**：同时更新本文件与 `apps/web/src/theme/AcknowledgmentsModal.tsx`，让每一份开源智慧都得到清晰体面的署名。
