# 023：桌面超壳（托盘秒切 Profile / 速问小窗）与零端口暴露受控远程通知审批桥

## 1. 目标与边界

1. **Windows 桌面超壳增强（`apps/desktop`）**：
   - 升级系统托盘菜单（**严格保持第 1 项状态文案 `空闲 | 运行中 | 待审批 | 回执待核对`、`打开` 与 `退出` 100% 兼容既有契约**）：新增二级菜单 **「切换 CLI Profile」**（直接调用预检与应用完成安全切换）、**「解除全部上游冷却」**（一键清空路由组冷却窗口）、**「打开速问小窗」**；
   - 新增轻量独立 **速问悬浮小窗（Quick Ask Window）**：复用沙盒与断网拦截策略，提供模型选择与单框速问（`Enter` 直接发送并实时流式展示回答），支持一键 **「在主工作台展开完整会话」** 自动唤起主窗口并定位至该会话；全局快捷键默认关闭，不抢占宿主机全局热键。
2. **默认关闭、零入站端口的受控远程通知与审批桥（Controlled Outbound IM Bridge）**：
   - 默认完全关闭；开启时仅使用出站轮询与推送（兼容 Telegram Bot `getUpdates / sendMessage` 协议，仅允许 `https://` 或本机回环 `http://127.0.0.1` / `localhost` 模拟端点），**严禁监听任何非回环网络接口**；Bot 凭据经 Windows DPAPI 加密存入 `credentials.sqlite`（`remote-bridge/bot`），绝不明文写入业务库；
   - 采用 **6 位短时效一次性配对码（5 分钟有效）** 绑定唯一授权 `chatId`，未配对来源消息一律静默丢弃并写入安全审计表；
   - 仅开放受控结构化指令：`/status`（脱敏状态摘要）、`/pending`（待审批列表与前像确认码）、`/approve <id> <code>` 与 `/reject <id>`；批准前实时重核磁盘文件前像 `sha256`、6 位前像派生确认码、单次消费状态与 Safe Mode 开关，前像漂移、错码、重放或 Safe Mode 开启时一律拒绝并审计；
   - 配置入口收纳在 `扩展与记忆` 顶栏按需弹出的「远程通知审批桥」模态窗内。

## 2. 接口契约与存储

- **SQLite 表**：
  - `remote_bridge_audit(id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, event TEXT NOT NULL, chat_id TEXT, detail TEXT NOT NULL)`
  - `host_settings` 键 `remote_bridge_config`（仅存非敏感开关、API 基址、已配对 `chatId`、`lastUpdateId` 与一次性配对票据哈希/状态，零明文 Token）
- **Core Loopback API**：
  - `GET /api/remote-bridge/state`、`POST /api/remote-bridge/config`、`POST /api/remote-bridge/pair-code`、`POST /api/remote-bridge/unpair`、`POST /api/remote-bridge/poll-once`
  - `POST /api/switchboard/unrest-all`
- **Desktop IPC**：
  - `remoteBridgeState`、`remoteBridgeSaveConfig`、`remoteBridgeSaveToken`、`remoteBridgeCreatePairCode`、`remoteBridgeUnpair`、`remoteBridgePollOnce`、`openQuickAsk`、`expandQuickAskSession`

## 3. 验收准则

1. Core 专项测试验证：非回环明文 `http://` 远程地址拒绝、未配对 `chatId` 静默丢弃并记审计、6 位配对码单次绑定、待审批项自动脱敏推送、错码/磁盘前像篡改/重复重放/Safe Mode 开启时远程批准被拒、正确确认码单次批准生效。
2. Electron 正式窗口 E2E 验证：托盘二级菜单秒切 CLI Profile 生效、托盘解除全部上游冷却、打开速问小窗流式问答并一键在主工作台展开完整会话、以及「远程通知审批桥」弹窗完成 Bot 凭据加密保存、配对与远程确认码批准闭环。
