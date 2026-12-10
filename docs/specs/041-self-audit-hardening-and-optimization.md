# 041 · 全仓自我审计问题修复、性能优化与安全交互加固

- **分支**：`feat/041-self-audit-hardening-and-optimization`
- **状态**：已合入主线

## 审计问题与修复清单

1. **网络与代理传输加固（`contracts/error-catalog.ts`、`relay-gateway/src/{proxy-transport,preset-network,embeddings,balance,index,stream}.ts`）**
   - 修复 SOCKS5 对 IPv6 字面量误发 `ATYP=0x03` 域名格式缺陷，改为标准 16 字节 `ATYP=0x04`；HTTP `407` 与 SOCKS5 鉴权拒绝对齐抛出 `PROXY_AUTH_FAILED`。
   - 修复 `openProxiedConnection` 先 `resume()` 后 `tls.connect()` 潜在丢缓冲字节、缺失前置取消检查及 `connectRawToProxy` 对端优雅 FIN 挂死缺陷；支持大小写 `Content-Encoding` 解压与清理过期响应头。
   - 打通 `embeddings`、`balance` 与 `connectivity` 的 `proxyUrl` / 受管 SSRF DNS 固定，为 `embeddings` 补齐 `16 MiB` `boundedJson` 内存上限；修复非路由组 HTTP 错误未 cancel 响应体流；统一全协议 `flushDone` 空工具参数 `"" -> "{}"`；修复 `extractPortaErrorCode` 对 `UPSTREAM_HTTP_429/503/5xx/401` 的正则误判并补齐 13 个运行态错误码。
2. **Core 聚合性能与 SSE 防漏（`packages/core/src/{usage-ledger,arena-service,tool-loop}.ts`）**
   - 将 `UsageLedger.cacheSavings` 的全表 `.all()` + `JSON.parse` 改造为基于 `idx_usage_created` 索引范围的流式 `stmt.iterate()` O(1) 堆内存单次解析聚合（配合按行容错解析自定义费率），移除未定价模型虚构 `gpt-5.4` 费用兜底并对齐日/总节省额一致性。
   - `ArenaService.subscribeGroup` 在超限销毁初始快照后立即返回不挂 `keepalive` 定时器，候选流式文本落库按 `150ms / 1024 字符` 节流并包裹自定义费率解析防崩；`persist()` 限制 `SQLITE_BUSY` 最多重试 60 次；`packages/core/package.json` 将 Windows 测试并发由 `--test-concurrency=6` 调整为 `--test-concurrency=2`，消除多工作树测试争用超时。
3. **桌面宿主容错、脱敏与无工作区支持包（`apps/desktop/src/{host,rolling-log,support-bundle,core-supervisor,bridge}.ts`）**
   - 宿主环境透传补齐 `all_proxy`；延长 Arena `/wait` 与 `swipe` 超时至 120s 并捕获非 JSON 响应；`stderrBuf` 设 64 KiB 上界；Windows `EBUSY` 日志轮转超 2 倍兜底截零。
   - 扩展日志/支持包脱敏规则覆盖 `Basic`、`porta-gw-*`、`HLHAYA_PORTA_*`、`?key=`、`scheme://token@host` 及更多敏感字段名；`readRedactedLogTail` 保留超长单行尾部且支持回溯 `.1` 轮转日志；允许无活动 `sessionId` 直接导出主机支持包。
4. **Web 错误提示、命令面板与编辑器体验（`apps/web/src/`）**
   - 为 `useChatWorkspace`、`useArenaSession`、`LiveExtensions`、`DiagnosticsPanel`（含零会话支持包兜底）接入 `formatPortaErrorMessage`，修正 Arena 开局失败误清输入，并实现切换会话自动清空工具徽标且设 64 条上限防内存增长（保留当前会话已完成候选的工具徽标显示）。
   - `CommandPalette` 补齐快速引导与诊断支持包命令、`aria-activedescendant`、视口自动滚动（含轻量 DOM 容错守卫）及全局 `Escape`；`OnboardingModal` 支持背景点击关闭、初始焦点与准确跳转；消除 `PreviewEditorPane` 与 `<ProposalComparison>` 的重复 Diff 渲染及双 `Ctrl+S`，修复 `ProblemsBar` 未扫描态标签。

## 封板验证结果

- 全八包 `typecheck`、`test` 均退出 `0`，总计 **324/324** 通过（`contracts` 3、`relay-gateway` 39、`media-channels` 16、`capability-bus` 56、`core` 122、`desktop` 43、`web` 37、`cli` 8，0 失败/0 跳过/0 取消）。
- `v3-scale-benchmark` 实测：`FTS5=2.94ms`、`Canvas800=0.64ms`、`CacheHeatmap5200=27.02ms`（< 80ms 门禁）、`Lorebook120=0.84ms`。
- Vite 构建零 `> 500 kB` 告警（主 JS `342.10 kB` / gzip `116.29 kB`，`CodeMirrorEditor` `346.93 kB`）；`impeccable detect apps/web/src --json` 返回 `[]`；L2 `-MaxFileLines 800` `PASS=9, WARN=0, FAIL=0`；独立对抗式代码审查收敛至 `BLOCKING FINDINGS: NONE`；`electron.exe` 残留进程 `0`。证据见 `F:\dev\cache\hlhaya_porta\v3-041-sealed-test.log`。
