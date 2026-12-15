# 046 · hlhaya 模型广场与分组直连

目标是用户在系统浏览器登录一次，回到 Porta 打开模型广场，选分组、选模型、开始对话。用户不需要创建密钥、粘贴令牌或添加 API。官方入口和自定义服务并存。当前为私有工作树的联调实现，已实现站点端授权和结算接入，尚未通过生产账号实测。客户端界面待接线。

## 已核对的站点能力

站点基于主线 30c31573 实现。模型广场的可见清单与当前账号可调用分组取交集。每次发送再次核对目录，复用站点的订阅、额度、定价和结算链。固定售价字段 fixed_sale_rate 优先于常规倍率，界面不自行推算最终账单。

## 界面如何接入

| 用户操作 | 主窗口受控调用 | 预期 |
| --- | --- | --- |
| 登录 hlhaya | `window.porta.plaza({action:'login'})` | 系统浏览器登录，返回 ready，含随机 session、groups、expiresAt 和可空 report。令牌、回调和校验串仅在宿主 |
| 打开广场 | 从 groups 按 name 搜索，模型已归属到分组 | 同一模型可属于多组，显示分组名和站点倍率。用户倍率为零也要保留，未返回的显示未知。动态折扣和分时计费不在客户端重算 |
| 选组和模型后发送 | `plaza({action:'ask',session,groupId,model,text})` | 分组使用正整数 ID，模型用该分组 models 中的 name。只发送本组最近十轮与当前文字，换组从空上下文开始 |
| 刷新或清空 | `plaza({action:'refresh',session})` 或 `plaza({action:'clear',session})` | 刷新失败时停止使用旧目录。清空只处理当前宿主的临时对话 |
| 取消登录或退出 | `plaza({action:'logout'})` | 立即丢弃本地授权、目录与对话，取消在途操作，已兑换的授权尝试远端撤销。revoked 为 false 时提示远端可能仍有效至过期 |

新登录会清理旧个人授权。入口仅供主窗口使用。收到 closed、拒绝或过期后清空窗口中的目录、选项和临时回答。模型不可用时保留草稿，展示重新选择操作。禁止帮用户切换计费组，禁止失败后改用个人密钥重试。桌面此路径先接非流式文字。安卓使用同一协议并支持流式文字，按账号和分组保存加密历史。项目指令和资料只在用户选择项目时发送。

## 站点接线

下表是新增的接入契约。固定签发者为 `https://api.hlhaya.cn`。HTTP 路由由站点提供。示例 Go 包位于 [integrations/hlhaya](../../integrations/hlhaya)，不随桌面宿主运行，不在本地代理用户请求。客户端未携带站点机密。

| 端点 | 站点职责 |
| --- | --- |
| GET /oauth/authorize | 固定回调、S256、state 和权限由网站核对。打开后先确认扣费账号，再明确授权。关闭页面取消。登录态变化需要重新确认 |
| POST /oauth/token | application/x-www-form-urlencoded。授权码 90 秒内凭 verifier 兑换一次。返回 access_token、token_type、expires_in、sub、scope。当前本机样例签发 900 秒有效期，不签发刷新令牌 |
| POST /oauth/revoke | 按 client_id 与 token 撤销。密码变更、封禁和设备退出需关联服务端会话撤销。浏览器交易和访问日志须去除 code、state、verifier、Cookie 与授权头 |
| GET /api/v1/porta/model-plaza | 用短期 Bearer，不带网站 Cookie。返回顶层 sub、groups、可选 report。每组含 id、name、rate_multiplier、可选 user_rate_multiplier、models，每个模型含 name 和可选 rate_multiplier、fixed_sale_rate。站点从已有广场与用户当前可调用分组取交集，只返回能处理文字对话的模型 |
| POST /api/v1/porta/chat/completions | 发送 group_id、model、messages 和 stream。站点允许可选 max_tokens，默认 2048，上限 4096。适配器复核主体、受众、权限、有效期和当前目录。实际调度必须再次校验账号状态、所选分组、模型、订阅、配额、限流、并发、当期价格与计费归属，拒绝静默回退。返回 Chat JSON 或 SSE，成功回复标明 stop |

Android 的 client_id 是 porta-android，回调固定为 `https://api.hlhaya.cn/porta/android/callback`，测试阶段使用浏览器打开限定应用包的 intent 链接。正式 App Links 仍需发布与正式签名匹配的关联，不能绑定调试证书。桌面使用 porta-desktop，回调限定随机非特权端口上的 `http://127.0.0.1:{port}/porta/callback`。权限固定为 profile:read、models:read、balance:read、chat:invoke。参考 [RFC 8252](https://www.rfc-editor.org/rfc/rfc8252.html)、[RFC 7636](https://www.rfc-editor.org/rfc/rfc7636.html)、[RFC 9207](https://www.rfc-editor.org/rfc/rfc9207.html)、[RFC 7009](https://www.rfc-editor.org/rfc/rfc7009.html)。

- 站点报告只提供当前钱包余额，单位必须为 CNY。缺少币种、统计或余额时保留未知。旧密钥模式另行解析。登录和刷新不建密钥，首次发送时按账号与分组绑定没有凭据值的计费记录。
- `NewGrants` 用于单进程联调，仅存授权码和访问令牌的摘要，进程重启全部失效。生产应接现有身份服务及支持事务、失效、撤销的共享存储，按账号和来源限流。没有可复用的收费主体时，先在网关增加受限的设备会话归属。普通网页令牌不能替代模型调用授权。
- 发布前用测试账号验证授权拒绝、跨组同名模型、余额为零、不可用的统计、撤销后再次调用、上游中断和一笔请求只记账一次。当前没有真实站点验收证据。未满足时保持入口关闭，保留原来的个人密钥和本机模式。
