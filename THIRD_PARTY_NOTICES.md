# 第三方许可

## 015 本机 MCP 服务

CLI 的 stdio 构建产物包含下列源包。构建步骤核对实际写入的模块，并在 CLI 的 dist 中随包复制许可证原文和 SHA-256。MCP 使用官方 TypeScript SDK。[官方源码](https://github.com/modelcontextprotocol/typescript-sdk)

| 包 | 版本 | 许可证 |
| --- | --- | --- |
| @modelcontextprotocol/sdk | 1.32.0 | MIT |
| ajv | 8.20.0 | MIT |
| ajv-formats | 3.0.1 | MIT |
| fast-deep-equal | 3.1.3 | MIT |
| fast-uri | 3.1.9 | BSD-3-Clause |
| json-schema-traverse | 1.0.0 | MIT |
| zod | 4.6.7 | MIT |
| zod-to-json-schema | 3.25.2 | ISC |

007 的媒体驱动按公开协议实现。项目自制回环夹具生成用于验收的 PNG 和 AVI。运行时沿用现有锁文件中的依赖。

008 使用 Node 自带 SQLite/FTS5，并沿用已有的 SSE 解析库。扩展传输按公开协议编写。AOCI 为外置宿主工具，由运行环境提供。

## Rice-dog/code-codex

工作区树、页签和草稿实现改编自固定版本 37dae6105b397eb789abb976f1c897a5f6bc0def。来源文件和改编范围见 [工作区面板声明](apps/web/src/workspace-dock/NOTICE-CODE-CODEX.md)。[上游许可证](https://github.com/Rice-dog/code-codex/blob/37dae6105b397eb789abb976f1c897a5f6bc0def/LICENSE)

MIT License

Copyright (c) 2026 Code-Codex contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## yetone/magpie

Revision f18d4e886bd4edcfe03faec1df0645274706cf2d. Provider presets, prefix-cache routing, cooldown classification and reversible CLI configuration editing are adapted in TypeScript.

MIT License

Copyright (c) 2026 yetone

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## farion1231/cc-switch

Revision 03e93b711191553e39363307c1767adac64df37c. The offline reference rate table uses a subset of standard text model prices from src-tauri/src/database/schema.rs.

MIT License

Copyright (c) 2025 Jason Young

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## 025 开放角色卡与极简设计灵感声明

`apps/web/src/zones/chat/tavern/` 下的 Character Card V1/V2/V3（JSON 与 PNG `tEXt` `chara`/`ccv3`）、World Info 关键词世界书及预设条目链解析器系依据社区公开数据格式规范由本仓以 TypeScript 净室独立编写，未复制任何上游 AGPL-3.0 源代码；完整开源与设计灵感致谢名录见 `docs/ACKNOWLEDGMENTS.md`。

## nexu-io/open-design

Revision de4359c6ee6b4f36f9585b7d6c146e26ccb7f2bf. Video model family parameter snapping (`packages/media-channels/src/video-snap.ts`) is adapted and extended from `apps/daemon/src/media-adapters/video.ts`.

Copyright 2026 Open Design contributors

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.

## CookSleep/gpt_image_playground

Revision bbddad706145f05e0b84946e1474b66707959747. Declarative dot-path HTTP image provider mapping (`packages/media-channels/src/custom-http-image.ts`), `@图N` inline prompt image mentions (`apps/web/src/zones/studio/gallery/promptImageMentions.ts`), and sketch arrow/pin annotation geometry (`apps/web/src/zones/studio/tools/SketchAnnotateModal.tsx`) are inspired by and adapted from `src/types.ts`, `src/lib/promptImageMentions.ts`, and `src/lib/sketch.ts`.

MIT License

Copyright (c) 2026 CookSleep

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## 026 ComfyUI 公开协议与工作流预检致谢声明

`packages/media-channels/src/comfy-inspector.ts` 与 `comfy-ws.ts` 按 ComfyUI 公开 HTTP/WebSocket 协议格式（`/object_info`、`/upload/image`、`/upload/mask`、`/interrupt`、`/free` 与 `/ws` 8 字节二进制预览头）由本仓以 TypeScript 净室独立编写，未拷贝任何上游 GPL-3.0 源代码；工作流缺失节点与缺失模型预检思路参考 `joaofernandes/comfystudio`（MIT，Revision `e137eefc0c04f460daf5cbe2cf972a392709398d`）。

## basketikun/infinite-canvas

Revision a848b4694c81409992bff6950a188a8c97ec6e1b. Creative workbench progressive disclosure, unified studio sub-view layout, and media node aspect-fit sizing math are inspired by and adapted from `basketikun/infinite-canvas`.

MIT License

Copyright (c) 2026 basketikun

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## 027 跨区拖拽、画廊交互与像素工具净室致谢声明

`apps/web/src/shared/drag-bus.ts`、`apps/desktop/src/native-drag.ts`、`apps/web/src/zones/studio/tools/pixelCutTools.ts` 与 `apps/web/src/zones/studio/canvas/` 由本仓以 TypeScript 净室独立编写（媒体节点比例缩放计算适配自上方 MIT 许可的 `basketikun/infinite-canvas`）：跨区拖放与空间卡片引用交互思路致敬 `Canvas-Chat`（MIT）与 `FreeCanvas`（Apache-2.0），连线松手径向派生下游节点交互致敬 `InvokeAI`（Apache-2.0），四角连通域去背景与均匀宫格切图交互思路致敬 `systemchester/FrameRonin`。

## 029 内置 LGPL-2.1+ FFmpeg 运行时与漫剧分镜时间线致谢声明

- **FFmpeg Project（LGPL-2.1+ / LGPL-2.1-or-later）**：桌面安装包在 `resources/portable-ffmpeg/bin` 附带经 SHA-256 校验锁定的 Windows x64 动态链接版 `ffmpeg.exe`、`ffprobe.exe` 及共享 DLL（`n9.1-7-gb19b76de55`，零 `--enable-gpl` / `--enable-nonfree` 编译项），由 `packages/core/src/ffmpeg-service.ts` 仅通过 `node:child_process.execFile` 独立子进程调用；上游 LGPL 许可证位于 `resources/portable-ffmpeg/LICENSE.txt`，对应精确提交源码包随附于 `sources/ffmpeg-source-b19b76de55.tar.gz`。
- **LocalMiniDrama、OpenCut、Pixelle-Video & comfystudio（MIT / Apache-2.0 思路致谢）**：`packages/core/src/omni-compiler.ts` 的 `@角色 / @场景` 多参考图槽位编译与首尾帧分流思路、`ffmpeg-service.ts` 的 `-sseof` 尾帧提取续接思路参考 `LocalMiniDrama`（MIT）；分镜配音与字幕自动化合片工作流思路参考 `Pixelle-Video`（Apache-2.0）；`apps/web/src/zones/studio/timeline/` 极简三轨时间线交互参考 `OpenCut`（MIT）与 `comfystudio`（MIT），全部模块由本仓以 TypeScript 独立编写。

## 030 DESIGN.md 品牌设计契约、Tweaks 免重跑微调与 HyperFrames 确定性动效致谢声明

- **nexu-io/open-design（Apache-2.0 思路与协议致谢）**：`packages/core/src/design-contract.ts` 的工作区 `DESIGN.md` 品牌设计令牌自动感知注入思路，以及 `packages/contracts/src/tweaks-html.ts` / `apps/web/src/shared/TweaksSidePanel.tsx` 的零 Token 声明式 `postMessage` 实时滑杆微调与参数原地固化设计，参考 `nexu-io/open-design`（Apache-2.0，上游完整许可证全文见上方章节），全部实现由本仓以 TypeScript 独立编写并在 `<iframe sandbox="allow-scripts">` 不透明 `null` 源沙盒内隔离执行。
- **heygen-com/hyperframes（Apache-2.0 思路致谢）**：`packages/core/src/hyperframes-service.ts`、`apps/desktop/src/offscreen-hyperframes.ts` 与 `apps/web/src/zones/chat/Mp4ChipCard.tsx` 的确定性逐帧寻位（`window.__portaSeekFrame(frame, fps)` + Web Animations API 时间轴暂停步进）结合内置 LGPL FFmpeg `image2pipe` 合成 `MP4-as-chip` 动效视频芯片理念，参考 `heygen-com/hyperframes`（Apache-2.0），由本仓在断网隔离的 Electron 离屏渲染分区中独立实现。
- **CherryHQ/cherry-studio（Apache-2.0 思路致谢）**：`packages/core/src/arena-service.ts` 与 `apps/web/src/zones/chat/ArenaComparisonRow.tsx` 的一问多模同屏并行流式竞速与择优采纳主线回复交互思路，参考 `CherryHQ/cherry-studio`（Apache-2.0），由本仓复用 SQLite 会话谱系树与无框羽量级卡片独立重写。
- **sub2api-cost-console & CodexBar（MIT 思路致谢）**：`packages/core/src/usage-ledger.ts` 与 `apps/web/src/zones/relay-hub/CacheSavingsHeatmap.tsx` 的 90 天 Prompt Caching 缓存命中率及省钱差额热力统计口径，参考 `sub2api-cost-console`（MIT）与 `CodexBar`（MIT），由本仓基于 `usage_logs` 与 `budget_rates` 纯 TypeScript 独立实现。

## CodeMirror 6（MIT License）

`apps/web/src/workspace-dock/components/CodeMirrorEditor.tsx` 与 `codemirror-languages.ts` 集成 `@codemirror/state`、`@codemirror/view`、`@codemirror/commands`、`@codemirror/language`、`@codemirror/search`、`@lezer/highlight` 及各语言增量解析包（[codemirror/dev](https://codemirror.net)），提供语法高亮、代码折叠、多光标与查找替换能力。

MIT License

Copyright (C) 2018-2026 by Marijn Haverbeke <marijnh@gmail.com> and others

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
