# 019：多模态视觉/文档输入与右侧受控 Artifact 实时预览舱

## 1. 背景与目标

为打通完整感官研发工作流，本阶段实现两项核心能力：

1. **四协议全链路多模态识图与受控文档切片挂载**：对话输入舱支持 `Ctrl+V` 直接粘贴剪贴板截图、拖拽图像/参考文档进入输入框，以及底栏低调的 `+ 附件` 按钮；图像经真实魔数与块结构校验后去重存入本地 CAS，并在 `relay-gateway` 四大协议适配器（`openai-chat`、`openai-responses`、`anthropic-messages`、`gemini-native`）中完整序列化出站；本地文本参考文档（`.md / .txt / .json / .csv / .log`）经二进制字节拒绝、敏感串脱敏与行列边界安全截断后随本轮对话发送。
2. **右侧受控 Artifact 预览舱（Sandboxed Artifact Viewer）**：助手回复中的独立 `html`、`svg`、`mermaid` 或结构化 `markdown` 产物在消息流内收纳为精致摘要卡，点击「预览产物」在右侧 `WorkspaceDock` 沙盒预览舱打开，严防外网泄露与特权桥逃逸，并支持源码切换与文件导出。

## 2. 安全与架构边界

- **图像魔数与体积硬门禁**：`packages/core/src/attachment-service.ts` 复用 `inspectStudioAsset` 逐字节校验 `PNG / JPEG / WebP` 文件头签名、IHDR/CRC 与尺寸边界（拒绝伪装后缀或截断损坏文件），单张上限严格限制为 **10 MiB**，单轮最多 **4 张**。SQLite `message_parts` 仅持久化轻量 `{ type: 'image', sha256, mimeType, byteLength, fileName }` 引用，调用 `RelayGateway` 前由 `ToolLoop` 从 `StudioCas` 动态装填原始 Base64 字节。
- **四协议无损兼容序列化**：
  - `openai-chat`：仅在消息含 `image` 分片时将 `content` 升维为 `[{ type: 'text' }, { type: 'image_url' }]` 数组，纯文本消息保持原有字符串形态确保零回归；
  - `openai-responses`：多模态消息采用 `[{ type: 'input_text' }, { type: 'input_image' }]` 结构；
  - `anthropic-messages`：映射为 `{ type: 'image', source: { type: 'base64', media_type, data } }`；
  - `gemini-native`：映射为 `{ inlineData: { mimeType, data } }`；
  - 反向代理入站解析器 `client-input.ts` 同步支持上述四类多模态图像分片还原。
- **受控文档边界**：仅接受 `.md / .txt / .json / .csv / .log` UTF-8 文本，拒绝含 `NUL` 的二进制文件，经 `redactSecrets` 脱敏后按最大 `32 KiB` / `400` 行在行边界安全截断并向界面返回精确截断范围。
- **Artifact 零信任沙盒铁律**：
  - HTML、SVG、离线 Mermaid 矢量图及 Markdown 报告统一运行在默认零脚本、无 `allow-same-origin` 的 `<iframe sandbox="" referrerPolicy="no-referrer" srcDoc=...>` 中（浏览器赋予不可逆 `null` 不透明源，天然阻断脚本执行、`window.top`、`window.porta`、`localStorage` 与 `cookie` 访问）；
  - `srcDoc` 头部强制前置注入严苛 CSP：`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none';">`，配合 Electron 主进程 `webRequest` 外网阻断实现双层 100% 网络封锁。

## 3. 验收条件

1. **四协议多模态字节级单测**：验证 `openai-chat`、`openai-responses`、`anthropic-messages`、`gemini-native` 出站报文及代理入站解析对 PNG/JPEG/WebP 原始字节 `sha256` 一致，伪造魔数与超限图像在入库前被精确拦截。
2. **正式 Electron 窗口多模态与沙盒拦截 E2E**：实窗验证 `Ctrl+V` / 挂载 PNG 与超长日志切片发往回环多模态上游，上游解码出站图像还原出与原图一致的 `sha256`；助手返回含恶意探测脚本（尝试读取 `localStorage`、`window.top.porta` 及 `fetch` 回环探测端口）的 HTML Artifact 与 SVG Artifact，点击「预览产物」后验证画面正常渲染，同时探测端口命中数为 `0`、特权与存储访问 100% 被沙盒拦截。
