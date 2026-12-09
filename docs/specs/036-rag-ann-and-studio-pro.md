# 036 · RAG 大库 ANN LSH 索引与代码分块、FFmpeg 硬字幕烧录及 Studio Pro 增强

- **状态**：已合入主线
- **所属分支**：`feat/036-rag-ann-and-studio-pro`

## 1. 规格范围与接口契约

### 1.1 RAG 大库 SimHash LSH 索引与代码嵌套感知分块（`contracts` + `core`）

1. **检索策略回执契约**：
   - [knowledge.ts](../../packages/contracts/src/knowledge.ts) 在 `KnowledgeQueryResult` 新增可选 `indexStrategy?: 'exact' | 'ann-lsh' | 'bm25'`。
2. **多表 SimHash Multi-Probe ANN 索引（[knowledge-ann.ts](../../packages/core/src/knowledge-ann.ts)）**：
   - 采用确定性 Rademacher 投影权重（4 张表 × 8-bit 桶键 = `0..255`，触发阈值 `ANN_THRESHOLD = 256`）。
   - [knowledge-schema.ts](../../packages/core/src/knowledge-schema.ts) 新增 `knowledge_ann_buckets(workspace_id, table_idx, bucket_key, chunk_id)` 及查表索引。
   - [knowledge-vault.ts](../../packages/core/src/knowledge-vault.ts) 在增量 `sync` 时同步写入桶键，对已存大库查询时懒回填桶表；当已嵌分块数 `> 256` 时经 4 表精确桶 + 1-bit Hamming 邻近桶（每表 9 桶）召回候选池并融合 `0.4 * bm25 + 0.6 * cos` 重排，返回 `indexStrategy: 'ann-lsh'`；无命中则透明回退全量精确扫描。
3. **代码嵌套作用域感知分块（[knowledge-chunker.ts](../../packages/core/src/knowledge-chunker.ts)）**：
   - 对 `.ts/.tsx/.js/.mjs/.py/.go/.rs` 等代码文件跟踪字符串/注释外花括号层级（Python 按顶层缩进）与顶层声明符号，优先在顶层定义边界分块并保留精确行号与符号标题，同时保持密钥脱敏。

### 1.2 Studio Pro 时间线硬字幕烧录、拖拽预监与智能抠图（`core` + `web`）

1. **FFmpeg `hard_burn_in` 硬字幕烧录（[timeline.ts](../../packages/contracts/src/timeline.ts) + [ffmpeg-service.ts](../../packages/core/src/ffmpeg-service.ts)）**：
   - `TimelineSubtitleMode` 与 `timelineRenderInputSchema` 新增 `'hard_burn_in'`。
   - 选择 `'hard_burn_in'` 时将转义 Windows 路径后的 `captions.srt` 经 libass `subtitles` 滤镜与音频混音统一编排（有外部配音时合入 `filter_complex` `[0:v]...[vout]`），使用检测出的视频编码器重编码输出 MP4，不挂载 `mov_text` 软字幕流。
2. **时间线标尺交互预监与智能边缘去底（`apps/web/src/zones/studio/`）**：
   - [TimelineTracksBar.tsx](../../apps/web/src/zones/studio/timeline/TimelineTracksBar.tsx) 导出纯函数 `pointerXToPlayheadSec` 与 `findActiveCaption`，标尺支持指针点击拖拽与键盘 `slider` 步进。
   - [TimelineWorkspace.tsx](../../apps/web/src/zones/studio/timeline/TimelineWorkspace.tsx) 新增实时分镜与台词预监窗（`data-timeline-preview-stage` / `data-timeline-caption-overlay`）及 `hard_burn_in` 下拉选项。
   - [pixelCutTools.ts](../../apps/web/src/zones/studio/tools/pixelCutTools.ts) 在保留 `floodFillMatteRgba` / `FloodFillMatteToPng` 兼容导出的基础上新增结合边界颜色统计、3×3 Sobel 梯度防穿透与距离羽化/去溢色净化的 `smartEdgeMatteRgba` / `smartEdgeMatteToPng`，接入 [GalleryMasonry.tsx](../../apps/web/src/zones/studio/gallery/GalleryMasonry.tsx)。
