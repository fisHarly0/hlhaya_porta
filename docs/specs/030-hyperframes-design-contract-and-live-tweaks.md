# 030：`DESIGN.md` 品牌设计契约、`HyperFrames` 确定性动效与 `Tweaks` 免重跑微调

- **所属阶段**：Stage 5（打通对话视觉工件与创作工坊：品牌令牌注入 + 代码确定性 60fps 动效视频 + 零 Token 实时滑杆微调）
- **前置依赖**：`029` 已快进合入 `main` 且内置 LGPL FFmpeg 链路验证通过、AOCI 四类漂移全为 `0`
- **开发工作树**：`F:\hlhaya_porta-worktrees\feat-030-hyperframes-and-live-tweaks`（分支 `feat/030-hyperframes-and-live-tweaks`）
- **必读本机参考文件**：
  - `D:\AAA PROJECT\别人的项目\open-design\apps\daemon\src\media\hyperframes-runtime.ts`（Apache-2.0，确定性帧时间轴与 `MP4-as-chip` 交付体验）
  - `D:\AAA PROJECT\别人的项目\open-design\design-templates\tweaks\` 与 `design-systems\`（Apache-2.0，参数微调面板协议与 `DESIGN.md` 结构规范）
  - `D:\AAA PROJECT\别人的项目\hyperframes\README.md` 与 `packages\`（Apache-2.0，HTML/CSS 帧同步驱动契约）
  - 本仓现有文件：`apps/web/src/zones/chat/WorkspaceArtifactsPanel.tsx`（或现有 Artifact 预览舱组件）、`packages/core/src/ffmpeg-service.ts`、`packages/core/src/context-service.ts`

---

## 1. 阶段目标与可观测交付

1. **工作区 `DESIGN.md` 品牌设计契约自动感知与注入**：
   - 当会话挂载授权工作区（或画布项目显式绑定 `design_contract_path`）且存在根目录 `DESIGN.md` 或 `.porta/DESIGN.md` 时，`packages/core/src/design-contract.ts` 只读解析其中的色彩令牌（背景/文字/强调色）、字体栈、圆角曲率、间距密度与动态克制准则，提炼为紧凑的 `DesignContractSummary`（上限 `1,200` 字符，防撑爆上下文）；
   - 当用户在对话区生成前端网页 Artifact、海报排版或 `HyperFrames` 动效卡片时，引擎自动附带该品牌契约，彻底告别每次生成都退回蓝紫渐变 AI 塑料模板风；
   - 工作区右侧边栏显示低调的「设计契约已生效」胶囊，支持一键预览当前解析出的色板与排版令牌，或临时关闭注入。
2. **`Tweaks` 免重跑实时滑杆热微调面板（Zero-Token Live Tweaks）**：
   - 凡是对话 Artifact 预览舱或创作工坊动效卡片中包含 `<script id="porta-tweaks-manifest" type="application/json">` 声明的 HTML/SVG 作品，预览舱右侧自动展开无框极简 **「微调（Tweaks）」面板**；
   - 支持五类声明式控件：`range`（可按住左右无感拖动的 Scrubby 数值滑杆）、`color`（色板拾取器）、`select`（枚举胶囊）、`boolean`（轻开关）、`text`（标题/标语文案热改）；
   - 用户拖动滑杆时，宿主通过结构化 `iframe.contentWindow.postMessage` 在 `< 16ms` 内实时驱动沙箱内的 CSS 变量或 JS 渲染状态，**全程零大模型重跑、零 API 扣费、零等待**；
   - 点击 **「固化当前参数」** 时，仅将最新 `values` JSON 原地写回 HTML 内的 `<script id="porta-tweaks-values" type="application/json">`，产出新版 Artifact 或动效源，血缘清晰可回退。
3. **`HyperFrames` 确定性代码动效视频通道（`MP4-as-chip`）**：
   - 弥补扩散视频模型“文字乱码、UI 演示变形、数据图表不准”的短板：Agent 只需产出符合 `window.__portaSeekFrame(frameIndex, fps)`（兼容 `HyperFrames` 时间轴钩子）的单文件自包含 HTML/CSS/Canvas 动效源码；
   - Daemon 通过受控的 Electron 隐藏离屏渲染器（严格断网沙箱，拦截一切外网/内网 HTTP 请求，仅允许内联资源与受管 CAS `porta-cas://` 资产）按帧步进（`frame = 0 .. totalFrames - 1`）精确捕获 `capturePage()` 帧字节流，直通 `029` 的内置 LGPL `ffmpeg.exe`（`image2pipe`）合成为丝滑 `30fps / 60fps` 的 MP4 资产写入 CAS；
   - 生成完毕后，对话流中直接内联渲染无框圆角 **`MP4-as-chip` 动效视频芯片**（悬停静音循环预览，支持按住直接拖入「创作工坊 · 无限画布」或「底栏三轨时间线」作为片头字幕卡/转场卡）。

---

## 2. 关键技术选型与取舍记录表

| 决策点 | 选定方案 | 为什么选它 | 放弃的替代方案及承受的代价 |
| :--- | :--- | :--- | :--- |
| 代码动效协议与许可证 | 采用 `HyperFrames`（Apache-2.0）思想的轻量纯标准 `window.__portaSeekFrame(frame, fps)` + CSS Web Animations API 暂停寻帧驱动 | 100% Apache-2.0 / MIT 自由分发，Agent 无需安装庞大脚手架，写一个 80 行单文件 HTML 就能出 60fps 视频 | 放弃 `Remotion`（非开源标准商业许可证限制分发）与实时录屏 `MediaRecorder`（掉帧、时长漂移、高负载下卡顿不具备帧级确定性）；代价是动效内的动画必须基于传入的 `t = frame / fps` 或受控 Web Animations 时间轴驱动 |
| 离屏帧捕获宿主 | Electron 主进程按需创建隐藏 `BrowserWindow({ show: false, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true } })` + 自定义会话拦截全部外部网络请求 | 直接复用安装包已有的 Electron Chromium 内核，零额外下载百兆 Playwright/Puppeteer 浏览器，且在主进程层 100% 封死 SSRF 与隐私外泄 | 放弃无 Electron 时的纯 Node Canvas 模拟（不支持现代 CSS Grid/模糊/中文字体排版）；在无桌面窗口的纯 headless CLI 单元测试中，提供确定性帧渲染器接口抽象（桌面真窗走真实 `offscreen BrowserWindow`，纯 Node 单测可注入测试帧生成器并由 E2E 测真实离屏窗口） |
| `Tweaks` 沙箱通信隔离 | 预览 `<iframe sandbox="allow-scripts">`（**严禁加 `allow-same-origin`**），仅通过 `postMessage` 传递白名单键值字典 | 即使模型产出的 HTML 含有恶意脚本，因源为 `null` opaque origin，完全无法读取宿主 `localStorage`、无法调守护进程 API、无法访问窄桥 `portaDesktop` | 放弃同源 DOM 直接读写；代价是在生成 HTML 时由宿主自动注入一段 28 行的轻量消息监听桥接脚本将键值同步至 `:root` CSS 变量与 `window.__PORTA_TWEAKS__` |

---

## 3. 要新建与修改的文件清单表

| 文件路径（相对仓库根） | 动作 | 职责说明 | 行数上限 |
| :--- | :--- | :--- | :--- |
| `docs/specs/030-hyperframes-design-contract-and-live-tweaks.md` | 新建 | 仓库内正式规格存档 | <= 200 行 |
| `packages/contracts/src/tweaks.ts` | 新建 | 定义 `DesignContractSummary`、`TweaksControlDef`、`TweaksManifest`、`HyperFramesRenderRequest` 与 `HyperFramesRenderResult` | <= 190 行 |
| `packages/contracts/src/desktop.ts` & `index.ts` | 修改 | 导出 `./tweaks.js`；桌面内部调度契约增加主进程受控离屏帧渲染回调接口 | <= 180 行 |
| `packages/core/src/design-contract.ts` | 新建 | 安全扫描授权工作区内 `DESIGN.md` / `.porta/DESIGN.md`（拒绝符号链接与目录穿越），提取色值、字体、圆角与动效准则摘要，生成系统提示词注入块 | <= 240 行 |
| `packages/core/src/tweaks-html.ts` | 新建 | 纯函数解析 HTML 内的 `porta-tweaks-manifest` 与 `porta-tweaks-values` JSON、校验控件边界、注入 28 行只读 `postMessage` 监听自举脚本、以及固化回写最新参数值 | <= 240 行 |
| `packages/core/src/hyperframes-service.ts` | 新建 | 编排确定性逐帧捕获流水线：校验帧数上限（最高 `60fps × 15s = 900` 帧）、将离屏 PNG/JPEG 帧流式喂入 `ffmpeg-service` `image2pipe`、落盘 CAS 并生成首帧封面缩略图 | <= 300 行 |
| `apps/desktop/src/offscreen-hyperframes.ts` | 新建 | Electron 主进程受控离屏渲染器：创建独立内存 `session.fromPartition` 拦截全部 `http/https/ws/file` 请求（仅放行 `data:` 与受管 `porta-cas:`），逐帧执行寻帧脚本并 `capturePage` | <= 240 行 |
| `apps/web/src/shared/TweaksSidePanel.tsx` | 新建 | 极简无框微调侧栏：渲染 Scrubby 拖拽滑杆、色板圆点、分段选择胶囊、一键重置默认值与「固化当前参数」按钮 | <= 280 行 |
| `apps/web/src/zones/chat/Mp4ChipCard.tsx` | 新建 | 对话流与画布通用的 `MP4-as-chip` 圆角动效卡片：显示帧率/时长微标、悬停静音预览、一键在微调舱打开源码微调、以及 `PortaDragBus` 原生拖向画布/时间线/桌面句柄 | <= 240 行 |
| `apps/web/src/zones/chat/ChatZone.tsx` & Artifact 预览组件 | 修改 | 集成工作区 `DESIGN.md` 状态胶囊、Artifact 预览舱挂载 `TweaksSidePanel`、识别 `hyperframes` 产物渲染 `Mp4ChipCard` | <= 480 行 |
| `apps/web/src/shared/tweaks-panel.css` | 新建 | Scrubby 滑杆、色板微标与 `MP4-as-chip` 悬浮卡片无框样式（兼容书页日/云白夜/终端黑夜） | <= 220 行 |
| `packages/core/test/design-contract-and-tweaks.test.mjs` | 新建 | 覆盖 `DESIGN.md` 解析与越界拦截、`tweaks-html.ts` 恶意 JSON 防御与参数固化回写、`hyperframes-service.ts` 帧序列管道合成 MP4 单测 | <= 300 行 |
| `apps/desktop/test/e2e-030-hyperframes-and-tweaks.test.mjs` | 新建 | Electron 真窗 E2E：验证 `DESIGN.md` 识别、拖动 `Tweaks` 滑杆 0 网络请求实时改变沙箱 iframe 背景与字号並固化、真实离屏渲染 30 帧 HTML 动效产出 `MP4-as-chip` 并验证外网请求被 100% 拦截 | <= 360 行 |

---

## 4. 核心契约与函数签名表

### 4.1 `TweaksControlDef` 控件契约表（`packages/contracts/src/tweaks.ts`）

| 字段名 | TypeScript 类型 | 必填 | 约束与行为说明 |
| :--- | :--- | :--- | :--- |
| `key` | `string` | 是 | 参数键名，匹配 `/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/`；自动映射为沙箱 `:root` 上的 `--tweak-<key>` CSS 变量 |
| `label` | `string` | 是 | 界面显示中文/英文短标签（最大 32 字符） |
| `kind` | `'range' \| 'color' \| 'select' \| 'boolean' \| 'text'` | 是 | 五类标准微调控件 |
| `defaultValue` | `number \| string \| boolean` | 是 | 初始默认值 |
| `min / max / step` | `number` | `range` 必填 | 数值滑杆上下界与步进；`unit` 可选（如 `'px' \| 'deg' \| 's' \| '%'`，注入 CSS 变量时自动拼接单位） |
| `options` | `{ label: string; value: string }[]` | `select` 必填 | 枚举项列表（最多 8 项） |

### 4.2 关键函数签名表

| 所在文件 | 函数签名 | 职责与调用方 |
| :--- | :--- | :--- |
| `packages/core/src/design-contract.ts` | `loadWorkspaceDesignContract(workspaceRoot: string): DesignContractSummary \| null` | 校验 `DESIGN.md` 为常规文件（非软链、体积 `<= 128KB`），提取色彩 Hex、字体名与核心设计戒律摘要 |
| `packages/core/src/tweaks-html.ts` | `extractAndInstrumentTweaksHtml(rawHtml: string): { sandboxedHtml: string; manifest: TweaksManifest \| null; currentValues: Record<string, unknown> }` | 解析内嵌 `TweaksManifest`，注入监听 `window.addEventListener('message', ...)` 的自举桥接层（同时同步更新 CSS `:root` 变量并派发 `CustomEvent('porta:tweaks', { detail })`） |
| `packages/core/src/tweaks-html.ts` | `bakeTweaksValuesIntoHtml(rawHtml: string, nextValues: Record<string, unknown>): string` | 校验 `nextValues` 符合 `manifest` 类型与数值范围后，幂等替换或插入 `<script id="porta-tweaks-values" type="application/json">`，不破坏其余源码 |
| `apps/desktop/src/offscreen-hyperframes.ts` | `renderHtmlFramesOffscreen(req: { html: string; width: number; height: number; fps: number; durationSec: number }, onFramePng: (index: number, png: Buffer) => Promise<void>): Promise<{ blockedRequests: string[] }>` | 在完全断网的隔离 `partition` 离屏窗口加载 HTML，循环调用 `window.__portaSeekFrame(i, fps)` 并暂停 CSS 动画至 `i / fps` 秒，抓取帧图像回调后销毁窗口释放内存 |

---

## 5. 安全与性能防呆细则

1. **离屏渲染零 SSRF 与防卡死熔断**：
   - `offscreen-hyperframes.ts` 通过 `session.webRequest.onBeforeRequest` 默认 `callback({ cancel: true })` 阻断所有 `http: / https: / ws: / wss: / file:` 请求（将拦截到的 URL 记录进 `blockedRequests` 供审计与测试断言），杜绝恶意 HTML 在渲染视频时探测本机端口或窃取本地文件；
   - 单次动效渲染硬性限制：分辨率上限 `1920x1080`，时长上限 `15` 秒，总帧数上限 `900` 帧，单帧脚本寻帧超时 `1,500ms`，防止 `while(true)` 死循环锁死渲染进程。
2. **`Tweaks` 高频拖动零卡顿**：
   - `TweaksSidePanel.tsx` 在指针滑动中使用 `requestAnimationFrame` 合批发送 `postMessage`，一帧最多推送 1 次参数字典，绝不在拖动过程中频繁触发后端持久化 API（仅在点击「固化当前参数」时写盘一次）。

---

## 6. 验收门禁与执行步骤

1. **单元测试（`packages/core/test/design-contract-and-tweaks.test.ts`）**：
   - 验证 `loadWorkspaceDesignContract` 正确提取 `DESIGN.md` 令牌，且当 `DESIGN.md` 是指向工作区外部敏感文件的符号链接时立即拒绝；
   - 验证 `extractAndInstrumentTweaksHtml` 与 `bakeTweaksValuesIntoHtml` 往返无损，非法类型/越界数值被安全钳制；
   - 验证 `hyperframes-service.ts` 接收 24 帧测试图像流并通过内置 LGPL `ffmpeg.exe` 产出帧率精确为 `24fps`、时长 `1.0s` 的合法 MP4 CAS 资产。
2. **Electron 真窗 E2E（`apps/desktop/test/e2e-030-hyperframes-and-tweaks.test.mjs`）**：
   - 在测试工作区放置一份 `DESIGN.md`（定义主色 `#1f4e3d`），验证对话区顶栏出现「设计契约已生效」胶囊且系统提示词组装结果包含该色值；
   - 打开含 `TweaksManifest`（含字号 `range` 与主色 `color`）且内嵌恶意 `<img src="http://127.0.0.1:9999/leak.png">` 的动态 HTML 作品：
     - 拖动字号滑杆，验证守护进程 LLM 请求计数保持 `0`，预览沙箱内标题计算字号实时变化，点击「固化当前参数」后重新打开仍保持新字号；
     - 点击「导出动效 MP4 芯片」，真实走 `offscreen-hyperframes.ts` + 内置 `ffmpeg.exe` 生成 `MP4-as-chip`，断言 `blockedRequests` 成功拦截了 `http://127.0.0.1:9999/leak.png`，且生成的 MP4 芯片可直接拖入 `无限画布` 变成视频节点。
3. **全量收口门禁**：
   - 单文件 `<= 500` 行，零 Emoji，`impeccable detect --json apps/web/src` 输出 `[]`；
   - 同步在四处致谢/许可证清单补充 `nexu-io/open-design`（Apache-2.0，`DESIGN.md` 与 `Tweaks` 交互致谢）与 `heygen-com/hyperframes`（Apache-2.0，确定性 HTML 动效视频理念致谢）；
   - `build / typecheck / test / L2 9/9` 全绿，残留子进程数为 `0`，快进合入 `main` 并独立提交 AOCI 索引验证 `0` 漂移。
