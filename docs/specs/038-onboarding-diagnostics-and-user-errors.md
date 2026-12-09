# 038 · 错误归因清单、脱敏支持包、三步引导与暗色自定义主题 `--cm-*` 修复

- **分支**：`feat/038-onboarding-diagnostics-and-user-errors`
- **状态**：已合入主线

## 目标与架构边界

1. **错误归因目录（`packages/contracts/src/error-catalog.ts` + `apps/web/src/shared/error-presenter.ts`）**：
   - 将鉴权/代理/路由限流/前像冲突/工作区越界/Core 崩溃熔断等 30 余类机器错误码归一为中文标题、成因、建议操作与目标功能区，未收录异常均经 `redactSecrets` 脱敏兜底。
2. **脱敏完整支持包（`apps/desktop/src/support-bundle.ts` + `bridge.ts` + `DiagnosticsPanel.tsx`）**：
   - 保持现有 `exportDiagnostics` 兼容性不变，新增 `exportSupportBundle` 原生窄桥，收集应用版本、平台、受信任工作区数、Core 自愈重启计数、健康状态、诊断摘要与经双重脱敏的 `host.log` 尾部（默认 256 KiB 截断，总包 `<= 2 MiB` 原子落盘）。
3. **三步快速引导（`apps/web/src/shared/OnboardingModal.tsx`）**：
   - 默认不自动弹窗（避免阻塞自动化验收或打断工作流），由左下角边栏按钮「快速引导」或 `porta:open-onboarding` 事件懒加载拉起，覆盖连接检测、渠道密钥与代理跳转、工作区授权三步就绪检查。
4. **暗色自定义主题 CodeMirror 修复（`apps/web/src/theme/tokens.ts` + `workspace-dock.css`）**：
   - 在 `applyThemeToDocument` 写入 `data-term-scheme="light" | "dark"`，令自定义暗色预设同步命中深色 `--cm-*` 语法高亮与选区变量，且系统深色模式不再覆盖显式浅色自定义主题。
