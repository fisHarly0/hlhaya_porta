# 037 · 出站代理传输（HTTP CONNECT / SOCKS5）、上游流式兼容矩阵与桌面端日志自愈

- **状态**：已合入主线
- **所属分支**：`feat/037-proxy-upstream-compat-and-resilience`

## 1. 规格范围与接口契约

### 1.1 出站代理传输与 SSRF / 凭据隔离（`contracts` + `relay-gateway`）

1. **契约与配置校验**：
   - [relay.ts](../../packages/contracts/src/relay.ts) 在 `RelayChannelConfig` 新增可选 `proxyUrl?: string`。
   - [config.ts](../../packages/relay-gateway/src/config.ts) 对 `proxyUrl` 执行协议白名单（`http:` / `https:` / `socks5:` / `socks5h:`）校验，禁止查询串与锚点；`RelayGateway.describeChannels()` 经 `maskProxyUrl` 剥离账号口令后再对上层展示。
2. **纯 Node 代理隧道实现（[proxy-transport.ts](../../packages/relay-gateway/src/proxy-transport.ts) + [preset-network.ts](../../packages/relay-gateway/src/preset-network.ts)）**：
   - `resolveProxyUrl` 严格遵循 **回环地址（`localhost`/`127.0.0.1`/`::1`）强制直连**、`NO_PROXY`/`no_proxy` 后缀及端口匹配旁路，以及 `channel.proxyUrl > HLHAYA_PORTA_PROXY > HTTPS_PROXY / HTTP_PROXY` 优先级。
   - `connectViaHttpProxy`（HTTP/HTTPS `CONNECT` + Basic `Proxy-Authorization`）与 `connectViaSocks5Proxy`（RFC 1928 握手与 RFC 1929 用户名密码认证）建立底层套接字隧道后通过 `createConnection: () => tunnelSocket` 接入 `fetchRelay`，完整保留 `WriteGate`（`authorize` → `commit`）与 `AbortSignal` 语义。

### 1.2 上游网关兼容矩阵加固（`relay-gateway`）

1. **`WireStream`（[stream.ts](../../packages/relay-gateway/src/stream.ts)）**：
   - 忽略纯空白 `data:` 心跳帧；
   - 解析 HTTP 200 SSE 内嵌 `error` JSON 中的状态码与重试提示词（`429` / `500` / `502` / `503` / `504` / `overloaded_error` / `rate_limit`）赋给 `RelayFault('UPSTREAM_ERROR', httpStatus)`，使首字输出前可自动故障转移到备用渠道；
   - 兼容 `delta.reasoning` 别名与 `<think>` 前导空白；
   - 新增 `finalizeOnEof()`：当 `openai-chat` 渠道已输出有效 `finish_reason` 后规范关闭流（省略 `data: [DONE]`）时正常结算，若未收到任何 `finish_reason` 仍判 `PREMATURE_EOF`。

### 1.3 桌面端脱敏滚动日志、代理白名单与 Core 崩溃限流自愈（`apps/desktop`）

1. **脱敏滚动日志（[rolling-log.ts](../../apps/desktop/src/rolling-log.ts)）**：
   - `redactLogLine` 统一屏蔽 `Bearer`、`sk-...`、`AIza...`、`ghp_...`、`x-api-key`、`proxy-authorization` 及 URL 内嵌 `://user:pass@` 口令。
   - `createRollingLogger` 默认按 `2 MiB × 3` 滚动写入 `{dataDir}/logs/host.log`。
2. **Core 监督与限流自愈（[core-supervisor.ts](../../apps/desktop/src/core-supervisor.ts) + [host.ts](../../apps/desktop/src/host.ts)）**：
   - `host.ts` 环境白名单新增 `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` / `HLHAYA_PORTA_PROXY` 大小写键透传。
   - `CoreRestartBudget` 限制 60s 滑动窗内最多自动拉起 Core **3** 次，意外非零退出后自动重绑新端口并重放动态工作区授权，耗尽预算或显式 `close()` 时有序关闭 `Vault` 与日志器。
