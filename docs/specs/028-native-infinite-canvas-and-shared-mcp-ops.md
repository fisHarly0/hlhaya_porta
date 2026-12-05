# 028：原生无限画布与前后端及 MCP 共享 13 类语义操作

- **所属阶段**：Stage 3（创作工坊「无限画布」子视图 + 内置操作栈与外部 MCP 同源操作协议）
- **前置依赖**：`027` 已快进合入 `main` 且 AOCI 四类漂移全为 `0`
- **落地分支**：`feat/028-infinite-canvas-and-mcp-ops`

---

## 1. 交付能力摘要

1. **创作工坊「无限画布（Infinite Canvas）」原生舞台**：
   - 采用原生 HTML5 `transform: translate3d(panX, panY, 0) scale(zoom)` + SVG 三次贝塞尔连线层，完整适配温润书页日、现代云白夜与终端黑夜三态令牌；
   - 支持七类画布节点（`CanvasNodeKind`）：`text-card`、`image-card`、`video-card`、`persona-card`、`comfy-recipe-card`、`generator-card`、`artifact-card` 与世界绝对坐标编组容器 `group`；
   - 支持视口平移（中键或按住 `Space`）、以光标为中心的平滑缩放（`0.1x – 4.0x`）、视口矩形虚拟裁剪（`computeVisibleNodeSet`）、框选橡皮筋、拖入本地图像按 `fitMediaNodeSize` 自适应尺寸建卡，以及从右端口拉线至空白处松手弹出 `CanvasRadialSpawnMenu` 快速派生兼容下游节点。
2. **前后端与外部 MCP 100% 同源的 13 类原子操作（`CanvasOp`）**：
   - 13 类确定性操作：`add_node`、`move_nodes`（拖动 `group` 自动同步平移组内未锁定成员）、`resize_node`、`update_node_data`、`delete_nodes`（删除 `group` 仅解绑成员 `parentId` 而不误删子卡）、`connect_edge`、`disconnect_edge`、`group_nodes`、`ungroup_nodes`、`align_nodes`、`z_order`、`set_viewport`、`clear_canvas`；
   - `applyCanvasOperations` 纯函数同时产出精确可逆的 `inverseOps`，驱动前端 100 步本地 `Undo / Redo`（切换工作区会话时自动清空历史栈防串仓）。
3. **SQLite 乐观并发锁、幂等日志与 MCP / SSE 双通道联动**：
   - `CanvasStore` 基于 `studio_canvases` 与 `studio_canvas_ops_log` 执行 `BEGIN IMMEDIATE` 事务，强制校验 `(workspace_id, op_batch_id)` 幂等与 `baseRevision` 乐观并发锁（过期返回 `409 CANVAS_REVISION_CONFLICT`）；
   - `porta mcp-serve` 在绑定授权工作区时新增暴露 `porta_canvas_read` 与 `porta_canvas_apply`（绑定工具数 `10 -> 12`，未绑定全局态维持 `3` 个工具不变）；
   - Daemon 提供 `GET /api/studio/canvas`、`POST /api/studio/canvas/apply`、`GET /api/studio/canvas/stream`（SSE `canvas.snapshot` + `canvas.updated` 实时推送）与 `POST /api/studio/canvas/nodes/:nodeId/generate`。

---

## 2. 实际落地文件清单

| 文件路径 | 职责说明 |
| :--- | :--- |
| `packages/contracts/src/canvas.ts` | `CanvasDocument`、`CanvasNode`、`CanvasEdge`、`CanvasViewport` 与 13 类 `CanvasOp` 契约 |
| `packages/core/src/canvas-ops.ts` | 13 类语义操作纯函数引擎、`fitMediaNodeSize`、端口兼容性与精确 `inverseOps` 逆操作推导 |
| `packages/core/src/canvas-store.ts` | SQLite `studio_canvases` / `studio_canvas_ops_log` 持久化、乐观并发锁与 SSE 订阅中心 |
| `packages/core/src/canvas-routes.ts` | `/api/studio/canvas*` HTTP / SSE 路由与画布生成器卡片执行管线 |
| `packages/core/src/mcp-inputs.ts` & `mcp-service.ts` | `porta_canvas_read` 与 `porta_canvas_apply` 工作区授权边界校验与执行 |
| `packages/cli/src/mcp-canvas-schema.ts` & `mcp-serve.ts` | MCP stdio Zod 参数 Schema 与工作区工具注册 |
| `apps/desktop/src/studio-bridge.ts` & `assets/preload.cjs` | 窄桥暴露 `studioCanvasRead`、`studioCanvasApply`、`studioCanvasGenerateNode` |
| `apps/web/src/zones/studio/canvas/*` | 无限画布视口、历史栈、节点卡、绝对坐标编组与连线、悬空径向派生菜单与无框样式 |
| `packages/core/test/canvas-store-and-mcp.test.mjs` | 13 类操作、`inverseOps`、409 冲突、客户仓隔离与 SSE 流实时推送单测 |
| `apps/desktop/test/e2e-028-infinite-canvas-mcp.test.mjs` | Electron 真窗画布交互、生成器卡片派生产物与外部 `mcp-serve` 实时写入联动 E2E |
