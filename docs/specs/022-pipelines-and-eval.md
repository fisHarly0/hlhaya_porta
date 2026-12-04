# 022：多阶段受控研发流水线与回归评测沙盒（Workflow Pipelines & Prompt Eval）

## 1. 目标与边界

在对话协作抽屉与中转路由总控台中分别补齐结构化多角色研发流水线与候选模型/路由组离线回归评测：

1. **可复用多阶段受控研发流水线（Multi-Stage R&D Pipelines）**：
   - 标准五阶段编排：`规划拆解 (plan) → 工程改码 (code) → 018 受控检查门禁 (check) → 独立只读审查 (review) → 汇总交付 (summary)`；
   - 支持按阶段绑定 `(channelId, model)`、指定 `018` 已登记检查 `checkProfileId`、设置最大自动返工轮次（`maxReworks <= 3`）及调用次数/美元硬预算上限；
   - 检查门禁非零退出或独立审查判定 `rework` 时，自动携带脱敏报错摘要进入下一轮返工；任一阶段前检测到契约文件哈希漂移（`CONTRACT_DRIFT`）或预算触顶（`BUDGET_EXCEEDED`）立即安全挂起；
   - 独立审查阶段严格只读执行，核验工作区受控文件摘要并锁定交付基线 SHA（`deliverySha256` 与 Git `baseCommit`）。
2. **渠道 / 模型批量回归对比沙盒（Prompt & Route Eval Runner）**：
   - 在中转路由顶栏提供按需弹窗「批量回归对比」，支持用 `2–10` 条本地用例（关键词 `mustInclude` 与 JSON 顶层键 `expectJsonKeys` 断言）对两个候选模型或 `group/<id>` 路由组执行回环对比；
   - 持久化每次评测对照表：平均延迟、首字延迟、缓存命中率、精确已知花费（`unknownUsageCount` 严格独立统计不按 0 元混算）与断言通过率。

## 2. 接口契约与存储

- **SQLite 表**：
  - `pipeline_runs(id TEXT PRIMARY KEY, session_id TEXT NOT NULL, workspace_id TEXT NOT NULL, body TEXT NOT NULL, updated_at TEXT NOT NULL)`
  - `eval_runs(id TEXT PRIMARY KEY, body TEXT NOT NULL, created_at TEXT NOT NULL)`
- **Daemon Loopback API**：
  - `GET /api/sessions/:sessionId/pipelines`：列出当前会话的流水线记录
  - `POST /api/pipelines`：校验受控目标文件、契约文件不重叠与检查配置，冻结契约基线 SHA 并异步启动五阶段流水线
  - `GET /api/pipelines/:id`：查询单条流水线实时阶段状态与脱敏日志
  - `POST /api/pipelines/:id/cancel`：中止运行中流水线与关联检查子进程
  - `GET /api/eval/runs`：读取最近评测报告列表
  - `POST /api/eval/run`：对双候选模型或路由组执行批量回归用例并落盘报告
- **Desktop IPC**：`pipelineList`、`pipelineGet`、`pipelineStart`、`pipelineCancel`、`evalList`、`evalRun`

## 3. 安全与渐进披露不变量

- `coder` 阶段仅允许写入 `targetFiles` 列表内的相对路径，严禁触碰 `contractPaths` 或越界路径；所有写盘经 `FileLedger.mutate` 登记 SHA 前后像收据。
- `reviewer` 阶段严格只读，执行前后核对 `targetFiles` 与 `contractPaths` 摘要不变。
- UI 遵循渐进披露：对话协作抽屉内使用紧凑横向五阶段状态条与 `<details>` 折叠日志；中转路由批量回归对比收纳于按需 `<SettingsDialog>` 弹窗内。

## 4. 验收准则

1. 单元与集成测试验证：`CONTRACT_DRIFT` 外部篡改契约自动挂起、`BUDGET_EXCEEDED` 超预算自动挂起、`unknownUsage` 不按 `$0` 混算。
2. Electron 正式窗口 E2E 验证：「第 1 轮改码 → `018` 检查失败自动触发第 2 轮返工 → 第 2 轮检查通过 → 只读独立审查通过 → 预算与交付 SHA 锁定」，以及中转路由双候选模型对比评测表生成与持久化。
