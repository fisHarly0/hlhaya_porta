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
