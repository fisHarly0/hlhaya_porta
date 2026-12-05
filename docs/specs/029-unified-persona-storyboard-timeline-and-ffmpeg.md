# 029：跨区统一角色卡、漫剧分镜三轨时间线与内置 LGPL FFmpeg

- **所属阶段**：Stage 4（打通酒馆叙事角色与创作工坊视觉/配音资产 + 分镜 `@角色` 编译 + 内置 LGPL FFmpeg 尾帧续接与三轨合片）
- **前置依赖**：`028` 已快进合入 `main` 且 AOCI 四类漂移全为 `0`
- **开发工作树**：`F:\hlhaya_porta-worktrees\feat-029-persona-timeline-and-ffmpeg`（分支 `feat/029-persona-timeline-and-ffmpeg`）
- **必读本机参考文件**：
  - `D:\AAA PROJECT\别人的项目\LocalMiniDrama\frontweb\src\components\UniversalSegmentOmniAtEditor.vue`（MIT，`@角色 / @场景 / @道具` 内联提及与资产槽位联动）
  - `D:\AAA PROJECT\别人的项目\LocalMiniDrama\backend-node\src\services\universalSegmentPromptBundle.js`（MIT，多参考图按序映射为 `@图片1..N` 与首尾帧/全能参考自动分流）
  - `D:\AAA PROJECT\别人的项目\LocalMiniDrama\backend-node\src\services\tailFrameLinkService.js`（MIT，`ffmpeg -sseof -1` 尾帧提取并回填下一镜首帧）
  - `D:\AAA PROJECT\别人的项目\comfystudio\src\` 与 `D:\AAA PROJECT\别人的项目\OpenCut\apps\web\`（MIT，轻量时间线片段裁切与播放头联动参考）
  - 本仓现有文件：`apps/web/src/zones/chat/tavern-cards.ts`、`packages/core/src/studio-store.ts`、`scripts/release-windows.ps1`、`scripts/release-layout.mjs`

---

## 1. 阶段目标与可观测交付

1. **跨区单真源角色与设定库（`UnifiedPersona` 持久化升级）**：
   - 将 `025` 在前端本地导入的酒馆角色卡正式升级为 Daemon SQLite `personas` + `lorebook_entries` 单真源表，由「对话 · 故事模式」与「创作工坊」双向实时共享；
   - 同一个角色同时承载 **叙事侧字段**（人设、场景、多开场白、世界书词条）与 **视听侧字段**（`visualAnchorPrompt` 固定外貌特征词、`avatarAssetId` 主立绘、`sheetAssetIds[]` 三视图/服装差分、`voiceAssetId` 参考配音样本）；
   - 在故事模式新建或导入的角色卡，切到「创作工坊」左侧可折叠「角色与场次演员表（Cast Drawer）」立即可见；在创作工坊为该角色生成满意定妆图并点击「设为角色主立绘」，切回故事模式聊天气泡头像同步更新；
   - 严格遵守客户隔离红线：绑定了客户接单隔离工作区（`workspace_scope !== ''` 且策略标记隔离）的角色与资产绝不跨工作区泄露。
2. **`@角色 / @场景` 全能多图参考编译器（`OmniReferenceCompiler`）**：
   - 在快创画廊悬浮舱、无限画布节点或分镜卡片中输入 `@苏晚 在 @雨夜天台 回头看向镜头` 时，编译器自动拉取「苏晚」的主立绘（及设定表首图）与「雨夜天台」场景锚点图，去重拼装为有序 `MediaReferenceInput[]`，并将提示词重写为下游模型可理解的规范文本（附带角色的 `visualAnchorPrompt` 与 `@图片1 / @图片2` 槽位映射）；
   - 智能分流：若仅含首帧或首尾两帧锚点且渠道支持 `first_frame / last_frame`，走首尾帧模式；若含 `>= 3` 张多角色/场景/服装参考图，自动切入全能多参考模式（`subject_ref / style_ref` 或 ComfyUI 多 `LoadImage` 槽位）。
3. **内置 Windows x64 LGPL-2.1 FFmpeg 与「一键抽尾帧续接下一镜」**：
   - 在 `scripts/release-windows.ps1` 与开发期工具缓存 `F:\dev\cache\hlhaya_porta\release-tools\` 中锁定经过 SHA-256 校验的 **Windows x64 LGPL-2.1 裁剪版 `ffmpeg.exe` + `ffprobe.exe`**（解压至打包目录 `resources/portable-ffmpeg/`，并在 `sources/` 附带对应版本 FFmpeg LGPL 源码归档包与构建配置说明）；
   - `packages/core/src/ffmpeg-service.ts` 按确定性顺序解析二进制路径：`HLHAYA_PORTA_FFMPEG_DIR` 环境变量 -> 安装包内置 `resources/portable-ffmpeg/bin` -> 开发缓存 `F:\dev\cache\hlhaya_porta\release-tools\portable-ffmpeg\bin`；
   - 当分镜 `Shot k`（或画布视频节点）生成完毕后，点击 **「取尾帧续接下一镜」**，Daemon 调用内置 `ffmpeg.exe -sseof -0.15 -i input.mp4 -frames:v 1 -update 1` 提取高清尾帧 PNG 写入 SHA-256 CAS（记录 `parentAssetId` 血缘），并自动填入 `Shot k+1` 的 `first_frame` 槽位，实现长镜头动作与光影无缝衔接。
4. **创作工坊第三形态：「漫剧分镜与底栏三轨时间线（Storyboard & 3-Track Timeline）」**：
   - 在 `StudioZone.tsx` 切换至「分镜时间线」（或在无限画布底部拉起可折叠时间线抽屉），严守极简主义，不做复杂多达几十轨的专业剪辑器，仅提供直觉清晰的 **三轨轻量时间线**：
     1. **画面轨（Video / Still Track）**：支持将画廊或无限画布中的视频片段与静态分镜图直接拖入排顺，支持拖拽片段左右边缘调整入出点（`trimStartSec / trimEndSec`）与静态图停留秒数（默认 `3.0s`）；
     2. **配音与音效轨（Audio Track）**：支持拖入角色 TTS 配音或旁白音频资产，设定起始偏移秒数与音量增益；
     3. **台词字幕轨（SRT Caption Track）**：与分镜台词文本双向绑定，自动按片段起止时间生成时间轴，支持一键导出独立 `.srt` 或在合片时渲染字幕；
   - 点击右上角 **「一键合片导出 MP4」**，由内置 LGPL FFmpeg 完成片段裁切、统一帧率/分辨率缩放垫黑、音画混音与字幕封装，写入 CAS 并支持直接拖出到 Windows 桌面。

---

## 2. 关键技术选型与取舍记录表

| 决策点 | 选定方案 | 为什么选它 | 放弃的替代方案及承受的代价 |
| :--- | :--- | :--- | :--- |
| FFmpeg 许可证与编码器链路 | 内置 **LGPL-2.1** 编译版 `ffmpeg.exe` + `ffprobe.exe`，通过 `node:child_process.execFile` 独立进程调用；H.264 编码器按 `libopenh264 -> h264_mf（Windows MediaFoundation 系统硬编）-> mpeg4` 自动探测回退 | 100% 满足 MIT 主仓分发合规（不触碰 GPL `libx264 / libx265`），同时做到用户零环境变量配置、离线开箱即用 | 放弃 GPL 全功能版 FFmpeg（会导致安装包受 GPL 传染）和 `@ffmpeg/ffmpeg` WASM 版（浏览器内存峰值高、速度慢 5–10 倍）；代价是不含 `libx264` 的 `crf` 参数，需在 `ffmpeg-service.ts` 针对 `libopenh264` / `h264_mf` 使用 `-b:v` 码率控制（如 `6M`）保证画质 |
| 字幕合成实现方式 | 默认采用 **Canvas 预渲染透明 PNG 字幕层 + FFmpeg `overlay` 滤镜**（硬字幕）与 **附挂 `mov_text` 软字幕流 / 独立 `.srt` 文件导出** 双模式可选 | LGPL 精简版 FFmpeg 未必编译了带复杂中文字体路径转义的 `libass`（且 Windows 盘符冒号 `F:\` 在 FFmpeg `subtitles=` 滤镜中极易转义失败）；用纯图像序列或 `mov_text` 在 Windows 中文路径下 100% 零翻车 | 放弃依赖 `subtitles='F\:/...'` `libass` 滤镜；通过 Daemon 侧 SVG/PNG 光栅化或前端 Canvas 导出透明字幕条再做 `overlay`，字体与极简 UI 完全一致且永不乱码 |
| 角色卡存储位置 | 统一迁入 Daemon SQLite `personas` + `lorebook_entries` 表（并为无后端纯静态 UI 预览保留内存回退适配器） | 只有落入 Daemon SQLite，故事模式会话、创作工坊 `@角色` 编译器、以及 `porta mcp-serve` 才能零拷贝共享同一份角色数据与 CAS 立绘资产 | 放弃 `025` 临时的浏览器 `localStorage` 单端存储；在 `029` 提供一次性前端自动迁移钩子，将 `hlhaya_porta.tavern.v1` 中的已有本地角色卡无损同步进 SQLite 后标记已迁移 |

---

## 3. 要新建与修改的文件清单表

| 文件路径（相对仓库根） | 动作 | 职责说明 | 行数上限 |
| :--- | :--- | :--- | :--- |
| `docs/specs/029-unified-persona-storyboard-timeline-and-ffmpeg.md` | 新建 | 仓库内正式规格存档 | <= 200 行 |
| `packages/contracts/src/persona.ts` | 新建 | 定义 `UnifiedPersona`、`LorebookEntryRecord`、`PersonaReferenceSlot` 与 SillyTavern V2/V3 互转契约 | <= 220 行 |
| `packages/contracts/src/timeline.ts` | 新建 | 定义三轨时间线 `StudioTimelineSpec`（`TimelineVideoClip`、`TimelineAudioClip`、`TimelineCaptionItem`）、尾帧续接回执与合片导出请求契约 | <= 200 行 |
| `packages/contracts/src/index.ts` | 修改 | 导出 `./persona.js` 与 `./timeline.js` | <= 130 行 |
| `packages/core/src/persona-store.ts` | 新建 | SQLite `personas` 与 `lorebook_entries` 建表、CRUD、工作区隔离过滤及 SillyTavern JSON/PNG `chara`/`ccv3` 服务端无损导入导出 | <= 340 行 |
| `packages/core/src/omni-compiler.ts` | 新建 | 解析提示词中的 `@角色名 / @场景名 / @图N`，查询 `PersonaStore` 与 `StudioStore` 拼装有序 `MediaReferenceInput[]`、注入 `visualAnchorPrompt` 并按模型能力自动分流首尾帧或全能参考 | <= 260 行 |
| `packages/core/src/ffmpeg-service.ts` | 新建 | 定位内置 LGPL `ffmpeg.exe` / `ffprobe.exe`、校验非 GPL 配置、探测可用编码器、执行媒体探测 `probeMedia`、尾帧提取 `extractTailFrame`、片段裁切与三轨合片 `composeTimelineMp4` | <= 360 行 |
| `packages/core/src/timeline-routes.ts` | 新建 | Daemon HTTP 路由：`/api/personas*`、`/api/studio/shots/tail-link`、`/api/studio/timeline/render` 及 `.srt` 下载端点 | <= 300 行 |
| `scripts/ensure-portable-ffmpeg.ps1` | 新建 | 开发/测试与打包共用的 LGPL-2.1 FFmpeg 缓存校验拉取脚本（锁定明确版本号与 SHA-256 摘要至 `F:\dev\cache\hlhaya_porta\release-tools\`，严禁无校验裸下载） | <= 140 行 |
| `scripts/release-windows.ps1` & `apps/desktop/packaging/source-notes.txt` | 修改 | `$inputLock` 增加 LGPL-2.1 FFmpeg 二进制包与对应源码归档包 SHA-256 锁定项，解压至 `$portable\resources\portable-ffmpeg` 并将源码包拷入 `$portable\sources\` | <= 140 行 |
| `apps/web/src/zones/studio/cast/CastSidebarDrawer.tsx` | 新建 | 创作工坊左侧可收起「演员与场景表」抽屉：展示跨区 `UnifiedPersona`、一键插入 `@角色`、拖图绑定主立绘/三视图/参考配音 | <= 300 行 |
| `apps/web/src/zones/studio/timeline/TimelineWorkspace.tsx` | 新建 | 分镜卡片序列 + 底栏三轨时间线主视图：支持拖入画廊/画布资产、一键「取尾帧续接下一镜」、播放头联动预览与合片导出状态条 | <= 380 行 |
| `apps/web/src/zones/studio/timeline/TimelineTracksBar.tsx` | 新建 | 画面轨/配音轨/SRT 字幕轨交互条：支持左右边缘拖拽裁切（`trimStartSec / trimEndSec`）、磁吸对齐、片段重排与内联改台词 | <= 340 行 |
| `apps/web/src/zones/studio/studio-timeline.css` | 新建 | 极简三轨时间线与演员表样式：细刻度标尺、圆角胶片块、零粗黑网格框，完整兼容书页日/云白夜/终端黑夜三态 | <= 280 行 |
| `apps/web/src/zones/chat/TavernDrawer.tsx` & `StudioZone.tsx` | 修改 | `TavernDrawer` 改为读写 `/api/personas`（含首次本地缓存自动上云端本地库迁移）；`StudioZone` 激活顶栏 `分镜时间线` 与画布底部折叠时间线 | <= 420 行 |
| `packages/core/test/ffmpeg-and-omni-compiler.test.ts` | 新建 | 真实调用本机内置 LGPL `ffmpeg.exe` 生成合成测试短视频 -> 验证 `probeMedia` -> 验证 `extractTailFrame` 提取最后一帧颜色一致 -> 验证三轨（2 段视频 + 1 段 WAV 正弦音 + 2 条 SRT 字幕）合片产出合法可播放 MP4 | <= 340 行 |
| `apps/desktop/test/e2e-029-persona-timeline-ffmpeg.test.mjs` | 新建 | Electron 真窗端到端验证：故事模式建角色「林默」-> 创作工坊绑定立绘 -> 分镜输入 `@林默` 编译生成 -> 点击「取尾帧续接下一镜」自动回填下一镜首帧 -> 三轨合片导出 MP4 并校验 `.srt` | <= 360 行 |

---

## 4. 核心契约与函数签名表

### 4.1 三轨时间线核心结构表（`packages/contracts/src/timeline.ts`）

| 类型名 | 关键字段 | 约束与默认行为 |
| :--- | :--- | :--- |
| `TimelineVideoClip` | `id, assetId, kind: 'video' \| 'image', trimStartSec: number, trimEndSec: number, durationSec: number, personaIds?: string[]` | 静态图 `kind === 'image'` 时 `trimStartSec = 0`，`durationSec` 默认 `3.0`（范围 `0.5..30`）；视频片段要求 `trimEndSec > trimStartSec` 且不超过源视频实测时长 |
| `TimelineAudioClip` | `id, assetId, timelineStartSec: number, trimStartSec: number, durationSec: number, gainDb: number` | `gainDb` 范围 `[-24, +12]`，默认 `0`；多段音频叠加使用 FFmpeg `adelay` + `amix` 混音 |
| `TimelineCaptionItem` | `id, startSec: number, endSec: number, speaker?: string, text: string` | 时间精确到毫秒，自动格式化为标准 `HH:MM:SS,mmm --> HH:MM:SS,mmm` SRT 块 |
| `TimelineRenderRequest` | `workspaceId, canvasId?, width: number, height: number, fps: 24 \| 30 \| 60, subtitleMode: 'soft_mov_text' \| 'burn_overlay' \| 'external_srt_only', timeline: StudioTimelineSpec` | 默认输出 `1280x720 @ 30fps`，所有输入 `assetId` 必须通过当前 `workspaceId` CAS 权限校验 |

### 4.2 关键函数签名表

| 所在文件 | 函数签名 | 职责与调用方 |
| :--- | :--- | :--- |
| `packages/core/src/omni-compiler.ts` | `compileOmniPrompt(input: { rawPrompt: string; workspaceId: string; explicitRefs: MediaReferenceInput[]; channelCaps: MediaDriverCapabilities }, deps: { personas: PersonaStore; studio: StudioStore }): CompiledOmniBundle` | 扫描 `@名称` 令牌，匹配同工作区或全局可见的 `UnifiedPersona`，自动追加角色主立绘并合并 `visualAnchorPrompt`，按模型最大参考图上限裁剪并输出有序引用数组与重写后提示词 |
| `packages/core/src/ffmpeg-service.ts` | `resolveBundledFfmpeg(): Promise<{ ffmpegPath: string; ffprobePath: string; versionLine: string; videoEncoder: 'libopenh264' \| 'h264_mf' \| 'mpeg4'; isLgplCompliant: boolean }>` | 定位二进制并执行一次 `-version` 与 `-encoders` 缓存探测；若输出含 `--enable-gpl` 或 `--enable-nonfree`，`isLgplCompliant` 置 `false` 并在打包自检阶段直接阻断报错 |
| `packages/core/src/ffmpeg-service.ts` | `extractVideoTailFrameToCas(videoAssetId: string, workspaceId: string): Promise<{ frameAsset: StudioAsset; width: number; height: number }>` | 从 CAS 读取源视频，使用 `execFile(ffmpegPath, ['-v', 'error', '-sseof', '-0.15', '-i', srcPath, '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'])` 提取尾帧字节写入 CAS 并登记 `tail_frame_of` 血缘 |
| `packages/core/src/ffmpeg-service.ts` | `composeTimelineToMp4Cas(req: TimelineRenderRequest): Promise<{ videoAsset: StudioAsset; srtText: string; durationSec: number }>` | 在 `F:\dev\build\hlhaya_porta\ffmpeg-scratch\<uuid>` 隔离临时目录中将各片段归一化为同分辨率/帧率/像素格式 `yuv420p`，拼接视频流、混流音频轨与字幕流，输出 MP4 写入 CAS 后 `finally` 彻底清理临时目录 |

---

## 5. 防呆与安全边界细则

1. **严防命令注入与路径越界**：
   - `ffmpeg-service.ts` 一律使用 `execFile` 传递字符串参数数组（`string[]`），**严禁使用 `exec` 或拼接 Shell 命令行**；
   - 所有传入 FFmpeg 的媒体输入均只能是通过 `StudioStore` + `StudioCas` 校验过的本地受管 CAS 文件路径，禁止将用户任意填写的本地系统路径或 `http://` URL 直接喂给 FFmpeg（彻底杜绝 FFmpeg HLS/concat 本地文件读取漏洞）。
2. **无音频轨或纯图片幻灯片兜底**：
   - 当时间线仅有若干静态分镜图、尚未录制任何配音轨时，`composeTimelineToMp4Cas` 自动挂载 `anullsrc=channel_layout=stereo:sample_rate=44100` 静音基准轨对齐总时长，确保导出的 MP4 在所有系统播放器与社交平台正常播放不报错。
3. **FFmpeg 子进程超时与取消**：
   - 所有 `execFile` 均绑定 `AbortSignal`（单次抽帧超时 `15s`，合片超时 `180s`），进程退出或测试收尾时确保 `0` 个残留 `ffmpeg.exe` 进程。

---

## 6. 验收门禁与执行步骤

1. **前置核查**：运行 `scripts/ensure-portable-ffmpeg.ps1 -Fetch` 将锁定的 Windows x64 LGPL-2.1 FFmpeg 二进制包与对应源码包拉取至 `F:\dev\cache\hlhaya_porta\release-tools\`，实测 `ffmpeg.exe -version` 不含 `--enable-gpl`。
2. **单元与真实媒体合成测试（`packages/core/test/ffmpeg-and-omni-compiler.test.ts`）**：
   - 用内置 `ffmpeg.exe` 的 `testsrc` / `color` 滤镜现场生成两段纯色测试 MP4（第 1 段前半红后半蓝，第 2 段绿）与一段 440Hz 正弦波 WAV；
   - 调用 `extractVideoTailFrameToCas` 抽取第 1 段尾帧，解析 PNG 像素断言为蓝色（证明抽到的是尾帧而非首帧）；
   - 调用 `composeTimelineToMp4Cas` 将两段裁切后的视频 + WAV 音轨 + 2 条中文 SRT 字幕合成为新 MP4，再用 `ffprobe.exe -print_format json -show_streams -show_format` 断言输出含合法视频流、音频流且总时长误差 `< 0.15s`；
   - 测试 `compileOmniPrompt` 对双角色 + 场景提及的引用顺序、去重、以及客户隔离工作区角色不可跨区引用。
3. **Electron 真窗 E2E（`apps/desktop/test/e2e-029-persona-timeline-ffmpeg.test.mjs`）**：
   - 在「对话 · 故事模式」创建角色「苏晚」，切至「创作工坊」演员表为其绑定测试立绘；
   - 在分镜模式输入 `@苏晚 推门走入咖啡馆` 生成第 1 镜视频，点击「取尾帧续接下一镜」验证第 2 镜首帧槽自动展示第 1 镜尾帧缩略图；
   - 在底栏三轨时间线拖入两镜视频、一段音频并修改第二句台词，点击「合片导出 MP4」验证任务完成且 CAS 落盘有效 MP4 文件。
4. **全量收口门禁**：
   - 单文件 `<= 500` 行，零 Emoji，`impeccable detect --json apps/web/src` 输出 `[]`；
   - 同步在四处致谢/许可证清单（`THIRD_PARTY_NOTICES.md`、`docs/ACKNOWLEDGMENTS.md`、`docs/reuse-registry.md`、`AcknowledgmentsModal.tsx`）补齐 `LocalMiniDrama`（MIT）、`OpenCut`（MIT）、`comfystudio`（MIT）与 **FFmpeg Project（LGPL-2.1）**；
   - `build / typecheck / test / L2 9/9` 全绿，残留子进程数为 `0`，快进合入 `main` 并独立提交 AOCI 索引验证 `0` 漂移。
