# 027：左轨合一「创作工坊」、全域弹簧拖拽总线与快创画廊 V3

## 1. 目标与边界

将原本割裂的图像工作台与视频工作台合并为左轨第 3 项统一 **`studio`（创作工坊，`Alt+3`）**，建立全站跨分区弹簧拖拽总线（`PortaDragBus`）与桌面原生文件拖出（`Native Drag-Out`），并交付无框极简「快创画廊 V3」与前端像素轻工具箱：

1. **左轨五栏精简合流**：左轨固定为 5 项（`对话与谱系 Alt+1`、`Git 存档树 Alt+2`、`创作工坊 Alt+3`、`中转路由 Alt+4`、`扩展与记忆 Alt+5`）；保留 `"image-studio"` 与 `"video-studio"` 的 `ZoneId` 兼容别名自动归一化至 `studio` 对应媒体模式。
2. **全域弹簧拖拽总线与原生拖出**：
   - `drag-bus.ts` 封装 `application/x-porta-entity` 载荷，仅当 `DataTransfer.types` 含该标识或 `"Files"` 时启动左轨 `380ms` 悬停弹簧切页，杜绝普通文本选区误触发；
   - `native-drag.ts` 在 Electron 主进程严格核验 `StudioCas` 根目录包含关系与非符号链接真身后，将资产暂存为带标准扩展名副本并调用 `webContents.startDrag` 支持拖向系统桌面或剪辑软件。
3. **快创画廊 V3 与无框悬浮创作舱**：
   - 顶栏分段切换 `画廊 | 无限画布 | 分镜时间线`，右侧按需滑出「任务队列与对账」（完整保留 `007 / 020` 的 `submit_uncertain` 查单核销、局部蒙版、A/B 对照与文稿分镜板）；
   - 自适应瀑布流画廊自动将父子血缘变体折叠为「版本胶片条（Version Strip）」；
   - 底部悬浮创作舱移植 `gpt_image_playground`（MIT）`@图N` 内联提及与光标索引换算，支持最多 16 张参考图芯片、ComfyUI PNG 工作流拖入自动反解动态参数表单与一键卸载显存；
   - 内置涂鸦批注画板（箭头、矩形框、编号坐标批注钉合成引导 PNG）与像素轻工具（四角 BFS 连通域容差抠图与 `N×M` 宫格批量切分入 CAS）。

## 2. 关键模块清单

| 模块路径 | 核心职责 |
| :--- | :--- |
| `packages/contracts/src/zone.ts` & `desktop.ts` | 新增 `"studio"` 分区、`DragEntityPayload` 与 `startAssetDrag` / ComfyUI 窄桥契约 |
| `apps/desktop/src/native-drag.ts` | CAS 真实路径包含校验、扩展名暂存与 `webContents.startDrag` 封装 |
| `apps/web/src/shared/drag-bus.ts` | `application/x-porta-entity` 读写、`380ms` 弹簧左轨钩子与跨区挂起落点转交 |
| `apps/web/src/zones/studio/StudioZone.tsx` | 创作工坊主容器、PNG 智能拖入嗅探（Comfy 工作流 / 酒馆角色卡 / 普通参考图）与视图路由 |
| `apps/web/src/zones/studio/gallery/GalleryMasonry.tsx` | 自适应瀑布流、父子血缘版本胶片条、原生拖出句柄与像素工具菜单 |
| `apps/web/src/zones/studio/gallery/StudioFloatingComposer.tsx` | 无框悬浮输入舱、图/视切换、`@图N` 提及浮层与 ComfyUI 动态暴露表单 |
| `apps/web/src/zones/studio/gallery/promptImageMentions.ts` | `@图N` 隐形边界标记、光标映射、重排与提交展开纯函数 |
| `apps/web/src/zones/studio/tools/SketchAnnotateModal.tsx` | 矢量箭头/矩形框选与编号坐标批注钉合成引导图弹窗 |
| `apps/web/src/zones/studio/tools/pixelCutTools.ts` | 纯前端四角 BFS 连通域容差羽化抠图与 `N×M` 网格切分纯函数 |

## 3. 验收门禁

1. Web 单测验证 `promptImageMentions.ts`（中英混合光标换算、重排与展开）、`pixelCutTools.ts`（纯色底四角连通域 Alpha 归零、`2×2` 宫格精确切分）与 `native-drag.ts` 越界/符号链接路径拦截。
2. Electron 真窗 E2E `e2e-027-studio-drag-and-gallery.test.mjs` 验证 5 项左轨、对话图片按住悬停左轨 `创作工坊` 满 `380ms` 弹簧切页落入 `@图1`、涂鸦批注合成入库、连通域抠图与 `2×2` 切图、以及 ComfyUI PNG 拖入嗅探提取动态表单。
3. 全仓 `build / typecheck / test / <=500行 / impeccable 0告警 / L2 9/9` 通过并同步四端致谢名录。
