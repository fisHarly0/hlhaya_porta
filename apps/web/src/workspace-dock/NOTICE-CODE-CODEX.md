# Third-Party Attribution — Code-Codex Explorer Core

本目录下的以下纯 TypeScript 状态与模型模块参考并改编自 `Rice-dog/code-codex` 固定提交：

- **上游仓库**：https://github.com/Rice-dog/code-codex
- **固定版本 SHA**：`37dae6105b397eb789abb976f1c897a5f6bc0def`（v0.6.57）
- **上游源文件范围（仅限 Code-Codex 原创 MIT 部分）**：
  - `packages/explorer-ui/src/tree-model.ts`
  - `packages/explorer-ui/src/file-filter.ts`
  - `packages/explorer-ui/src/features/preview/tab-store.ts`
  - `packages/explorer-ui/src/features/preview/draft-store.ts`
  - `packages/explorer-ui/src/features/workspace/directory-jobs.ts`
  - `packages/explorer-ui/src/features/workspace/preview-editing.ts`
- **明确排除范围**：未引入上游 `THIRD_PARTY_NOTICES_ZH_CN.md` 所列任何第三方背景 Shader、图片、视频素材、`crates/launcher`、`crates/cdp-client` 或安装器。
- **Porta 侧主要改编**：
  1. 页签与草稿键扩展为 `(workspaceId, relativePath)` 复合隔离键，避免多 worktree 同名文件串台；
  2. 保存校验对齐 Porta `expectedSha256` 完整原始字节指纹及 BOM / `LF` / `CRLF` / `MIXED` 换行保护；
  3. 增加人工手改、Agent 审批提案、存档回退三类来源台账及冲突双版本并排保留语义。

---

## Upstream MIT License Notice

```text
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
```
