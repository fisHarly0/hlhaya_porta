# 026：统一媒体脊柱升级、ComfyUI 全血引擎与防呆参数吸附器

## 1. 目标与边界

在不破坏既有 007/021 媒体血缘账本、幂等键与 `submit_uncertain` 安全防线的前提下，解除 `packages/media-channels` 的五大单图/静态绑定限制，交付四项核心能力：

1. **ComfyUI 参考图与蒙版确定性上传**：解除 `comfyui-local` 对参考资产数量的零值限制，支持最多 8 张参考资产按确定性文件名 `porta_${sha256.slice(0, 16)}.png` 上传至 `/upload/image` 或 `/upload/mask`，并将返回名称写回目标节点输入后再固化 `workflowSha256`。
2. **ComfyUI 工作流反解、动态字段推断与预检**：纯函数读取 ComfyUI 生成 PNG 的 `tEXt` / `iTXt`（`prompt` 与 `workflow` 块）或 API JSON，按 `_meta.title` 显式暴露标记（`$expose` / `[暴露]`）或核心采样节点自动推断可暴露控件，并对照 `/object_info` 输出缺失节点类型与缺失权重模型清单。
3. **ComfyUI WebSocket 潜空间预览解码与显存释放**：支持 `/ws?clientId=...` 实时状态监听、大端序 8 字节二进制预览帧解码（`eventType = 1` JPEG/PNG 与 `eventType = 4` 带 JSON 元数据预览帧）、`/interrupt` 中断与 `/free` 卸载模型显存；预览帧仅通过内存 SSE（`<= 4 fps`，单帧 `<= 512 KiB`）转发至订阅客户端，绝不落入 SQLite 或 CAS 磁盘。
4. **多产物 Batch、视频参数防呆吸附与声明式自定义 HTTP 生图驱动**：
   - 单次任务支持 `batchCount` `1..8` 多候选产物入库；
   - 移植并增强 `open-design`（Apache-2.0）视频参数防呆吸附器，按 `seedance / wan / veo / kling / generic` 五类家族自动规整 `duration`、`resolution`、`size` 并生成 `snappedParamsNote`；
   - 吸收 `gpt_image_playground`（MIT）声明式点路径映射思路，新增 `custom-http-image` 同步/异步 HTTP 生图驱动，强制执行私网 SSRF 拦截与 CAS 魔数核验。

## 2. 架构与关键契约

| 模块路径 | 核心导出 | 说明 |
| :--- | :--- | :--- |
| `packages/contracts/src/comfy.ts` | `ComfyApiNode`、`ComfyExposedField`、`ComfyWorkflowPreflight`、`ComfyLivePreviewEvent`、`CustomHttpImageProviderSpec`、`StudioRecipeRecord` | 跨包契约定义 |
| `packages/media-channels/src/comfy-inspector.ts` | `extractComfyWorkflowFromPng`、`inferExposedFields`、`preflightComfyWorkflow` | PNG 块解析、字段提取与 `/object_info` 预检 |
| `packages/media-channels/src/comfy-ws.ts` | `decodeComfyBinaryFrame`、`uploadComfyReference`、`interruptComfyPrompt`、`freeComfyMemory`、`connectComfyPreviewStream` | ComfyUI 二进制帧解码、上传、中断、释放显存与 WS 监听 |
| `packages/media-channels/src/video-snap.ts` | `deriveVideoFamily`、`snapDuration`、`snapResolutionToken`、`snapVeoSize`、`normalizeVideoRequestByFamily` | 视频家族参数合法值自动吸附纯函数 |
| `packages/media-channels/src/custom-http-image.ts` | `extractByDotPath`、`assertCustomHttpTargetAllowed`、`runCustomHttpImageDriver`、`pollCustomHttpImageDriver` | 声明式 JSON 点路径同步/异步 HTTP 生图驱动 |
| `packages/core/src/studio-comfy-routes.ts` | `studioComfyRoute`、`StudioPreviewHub` | `/api/studio/comfy/{inspect,preflight,free,interrupt,recipes}` 与 `/api/studio/jobs/:id/stream` SSE |

## 3. 安全与合规约束

- **零强传染源码复制**：ComfyUI（GPL-3.0）仅对照公开 HTTP/WebSocket 协议格式独立编写客户端；`open-design`（Apache-2.0）与 `gpt_image_playground`（MIT）按许可证要求在 `THIRD_PARTY_NOTICES.md`、`docs/ACKNOWLEDGMENTS.md`、`docs/reuse-registry.md` 与 `AcknowledgmentsModal.tsx` 完整署名。
- **SSRF 防护**：`custom-http-image` 默认拦截 `10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`169.254.0.0/16`、`127.0.0.0/8` 与 IPv6 环回/链路本地地址，仅在宿主管理员显式配置本机 loopback 端点且 `allowLoopback: true` 时放行同源本机服务。
- **确定性血缘**：ComfyUI 参考图注入后立即重算 `workflowSnapshotJson` 与 `workflowSha256` 存入任务回执与产物血缘，确保历史配方可 100% 审计复现。

## 4. 验收门禁

1. `packages/media-channels/test/comfy-and-snap.test.mjs`：本机 `127.0.0.1` 随机端口模拟 ComfyUI HTTP + RFC 6455 WebSocket 服务与自定义 HTTP 生图服务，覆盖 PNG `tEXt` 反解、缺失节点/模型预检、双参考图上传、Type 1 / Type 4 二进制预览帧解码、Batch 4 图 SHA-256 入库、`/interrupt` 与 `/free` 计数、五类视频家族参数吸附及自定义 HTTP SSRF 拦截。
2. `packages/core/test/studio-comfy-routes.test.mjs`：验证 Core 路由 `/api/studio/comfy/{inspect,preflight,free,interrupt,recipes}` 与 `/api/studio/jobs/:id/stream` SSE 预览帧节流广播及 `studio_recipes` 持久化。
3. 全仓 `build`、`typecheck`、`pnpm test`、文件行数 `<= 500`、`impeccable detect` 0 告警与 `L2` 发布门禁全绿。
