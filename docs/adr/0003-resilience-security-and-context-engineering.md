# ADR-0003：本机回环鉴权、流式防污染熔断、工具懒加载与作用域记忆边界

- **日期**：2026-12-03
- **状态**：已采纳（v0.1.0 自审增强）

## 背景

对 `v0.1.0` 初版契约与本地已有研究资料（`cc-switch` 代理源码、`2026-11-17` 工作空间评审、`2026-11-24` 个人 Agent 论文包及 2026 工具懒加载/上下文压缩论文）做交叉自审后，识别出 6 项必须在工程实现前封死的真实缺陷：
1. 仅监听 `127.0.0.1` 无法防御浏览器跨站 localhost 请求与 DNS Rebinding；
2. SSE 流式接口先回 `HTTP 200` 再卡死或中途断流，仅靠状态码重试会导致白等超时、重复扣费或残缺 JSON 工具调用污染上下文；
3. 跨中转站切换模型时，协议私有思考签名（`signature` / `encrypted_content`）与工具 JSON Schema 方言差异会导致上游 `400` 拒收；
4. 全量注入 MCP 与扩展工具 Schema 会带来每轮上万 Token 的“MCP 税”并击穿前缀缓存；
5. 图像与视频资产缺少生成配方（Recipe）与带角色血缘（首帧/尾帧/风格参考），跨天无法复现；
6. 对话文件回退与 Git 存档区若各搞一套恢复机制会互相覆盖，全局记忆若不隔离会污染接单客户项目。

## 决定

1. **回环安全双门禁**（`security.ts`）：Daemon 每次启动生成随机 `bootToken` 并强制校验 `Origin` / `Host` 白名单，统一使用 `ApiEnvelope<T>` 返回结构。
2. **流式状态边界与熔断器**（`relay.ts`）：配置 `ttftTimeoutMs` / `idleChunkTimeoutMs` 与 `CircuitBreakerPolicy`；仅 `preFirstToken=true` 允许无感切备用站，中途断流发出 `stream_reset` 并丢弃未闭合的工具参数分片。
3. **跨协议状态清洗与缓存友好编排**（`relay.ts`）：引入 `ProviderOpaqueMeta`（同协议保留、跨协议剥离）、`<think>` 标签流式解析、`sanitizeToolSchema`，并将请求拆为 `staticSystemPrefix` 与后置 `dynamicContextSuffix` 以保护上游前缀缓存。
4. **工具懒加载 + ACI 输出 + 防失忆压缩**（`capability.ts`、`session.ts`）：常驻 `eager` 工具 ≤ 10 个，其余走 `deferred` 一行摘要按需展开；工具输出采用带行号范围、锚点与 `nextActionHint` 的 `ToolExecutionOutput`；上下文压缩强制锁定 `pinnedInvariantRefs` 不参与删减。
5. **媒体配方与角色血缘**（`media.ts`）：每个 `MediaAssetRef` 绑定 `sha256`、`MediaRecipeSnapshot` 与带 `MediaReferenceRole` 的父资产引用。
6. **统一快照与三层防串味记忆**（`capability.ts`、`memory.ts`）：文件级 Rewind 与审批共用 `FileSnapshotRecord` 哈希前像并受 `GitWorkspaceGuard` 约束；记忆划分为 `global-user / repo / session` 三层，接单仓支持 `clientProjectIsolated: true` 阻断个人偏好串入。

## 代价与约束

- `packages/relay-gateway` 与 `packages/core` 在 Phase 1 的测试矩阵相应增加（须覆盖首字超时切换、中途断流防污染、熔断冷却与无 Token/非法 Origin 拦截）；
- 工具懒加载与上下文压缩的实际 Token 节省率、缓存命中率在当前阶段属于**已接入契约、效果待真实任务验证**，不在文档中预填未经本机实测的收益百分比。
