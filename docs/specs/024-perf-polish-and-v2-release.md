# 024：全栈大数据量性能压测、键盘流精修、全文档收口与 Windows `2.0.0` 旗舰发布

## 1. 目标与边界

1. **高负载流畅度优化与确定性压测基准**：
   - 在 SQLite 基础 Schema 中补齐 `idx_sessions_list` 与 `idx_usage_created` 复合索引；
   - `MessageStream` 对超过 `120` 条消息的长会话默认启用尾部窗口化渲染（`WINDOW_PAGE_SIZE = 120`），支持按需展开更早批次或在检索跳转目标位于更早区间时自动扩容定位；
   - 编写 `high-load-benchmark.test.mjs` 针对单会话 **620 条历史消息**、Git 存档库 **1,020 个提交节点**、遥测台账 **5,200 条记录**、知识库 **2,112 个文档分块** 验证读取与检索耗时达标。
2. **全局视觉、快捷键与 CLI 终审**：
   - `Ctrl+K` 全局命令面板收录直跳：受控验证台、沙盒产物预览舱、会话回收站、CLI Profile 总控台、批量回归对比沙盒、本地混合检索项目知识库、受控远程通知与审批桥及日夜主题切换；
   - `porta` CLI 新增 `doctor` 只读诊断与 `switch` 快捷切换别名（含 `porta switch profile <name> --yes`），桌面主程序支持 `--quit` 单实例优雅退出信号；
   - 走查全仓 `.ts / .tsx / .css` 文件均 **≤ 500 行**，`impeccable detect --json apps/web/src` 告警数为 **0**。
3. **Windows `2.0.0` 旗舰发布与实机安装卸载验收**：
   - 升级根 `VERSION` 与全工作区 `package.json` 至 `2.0.0`，完整同步 `README.md`、`docs/{design,handoff,verification,reuse-registry}.md`；
   - 运行 `scripts/release-windows.ps1 -OutputRoot F:\dev\build\hlhaya_porta\release-2.0.0` 产出 `hlhaya-porta-2.0.0-setup-x64.exe` 与 `portable\Porta.exe`，并通过 `scripts/release-verify.ps1` 完成隔离净室安装、3 次冷启动计时、托盘驻留进程树内存采样、`porta` CLI（`--help / status / doctor / switch / mcp-serve`）实机调用与卸载保留用户数据验证。
