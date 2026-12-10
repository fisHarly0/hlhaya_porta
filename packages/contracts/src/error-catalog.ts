import { redactSecrets } from './redact.js';

export type PortaErrorActionTarget =
  | 'relay-hub'
  | 'extensions'
  | 'chat'
  | 'workspace'
  | 'connection'
  | 'onboarding';

export interface PortaErrorInfo {
  code: string;
  title: string;
  detail: string;
  actionHint: string;
  actionTarget?: PortaErrorActionTarget;
  retryable: boolean;
}

interface CatalogTemplate {
  title: string;
  detail: string;
  actionHint: string;
  actionTarget?: PortaErrorActionTarget;
  retryable: boolean;
}

const CATALOG: Record<string, CatalogTemplate> = {
  UNAUTHORIZED: {
    title: '认证失败（未授权）',
    detail: '上游或本机服务拒绝了当前访问凭据。',
    actionHint: '请在中转路由重新核对或加密保存 API 密钥，若为本机 HTTP 连接请检查启动令牌。',
    actionTarget: 'relay-hub',
    retryable: false,
  },
  INVALID_API_KEY: {
    title: 'API 密钥无效或已过期',
    detail: '上游接口返回 401/403，密钥可能已吊销或无对应模型权限。',
    actionHint: '请前往「中转路由」更新密钥或切换备用渠道。',
    actionTarget: 'relay-hub',
    retryable: false,
  },
  UNAUTHORIZED_CREDENTIAL: {
    title: '受管凭据绑定未授权',
    detail: '渠道凭据修订号或端点地址与受管配置不一致。',
    actionHint: '请在中转路由刷新渠道状态后重新保存密钥。',
    actionTarget: 'relay-hub',
    retryable: false,
  },
  NO_ENABLED_CHANNEL: {
    title: '暂无已启用的模型渠道',
    detail: '当前没有处于启用状态的推理渠道，无法发起对话。',
    actionHint: '请打开「中转路由」至少启用一个渠道，或点击左下角「快速引导」完成初始配置。',
    actionTarget: 'relay-hub',
    retryable: false,
  },
  NO_MATCHING_CHANNEL: {
    title: '无渠道匹配所选模型',
    detail: '已启用渠道均未声明或映射当前选择的模型名称。',
    actionHint: '请切换对话模型，或在中转路由为渠道补充模型白名单/别名映射。',
    actionTarget: 'relay-hub',
    retryable: false,
  },
  CHANNEL_COOLDOWN: {
    title: '候选渠道正在熔断冷却',
    detail: '相关渠道因连续限流或故障进入短暂退避保护期。',
    actionHint: '可稍等片刻后重试，或在中转路由解除冷却/启用其他备用渠道。',
    actionTarget: 'relay-hub',
    retryable: true,
  },
  BUDGET_EXCEEDED: {
    title: '已触及预算限额',
    detail: '当前渠道或全局策略的每日/每次调用预算已耗尽。',
    actionHint: '请在中转路由检查额度与熔断设置，或放宽预算阈值。',
    actionTarget: 'relay-hub',
    retryable: false,
  },
  ALL_CANDIDATES_FAILED: {
    title: '全部候选渠道均请求失败',
    detail: '主站与所有备选渠道在本轮请求中均未返回可用响应。',
    actionHint: '请检查网络与代理配置，或前往「扩展/诊断」导出支持包排查上游报错。',
    actionTarget: 'relay-hub',
    retryable: true,
  },
  PREMATURE_EOF: {
    title: '流式输出在完成前意外中断',
    detail: '上游连接过早关闭且未收到结束标记，部分回复可能未完整送达。',
    actionHint: '请重试当前轮次；若频繁出现，可检查代理超时设置或切换上游协议/渠道。',
    actionTarget: 'chat',
    retryable: true,
  },
  PROXY_CONNECT_FAILED: {
    title: '代理隧道连接失败',
    detail: '无法通过配置的 HTTP CONNECT 或 SOCKS5 代理建立到目标站点的连接。',
    actionHint: '请确认本地/远程代理端口正在监听、协议类型正确，或在渠道配置中留空代理改用直连。',
    actionTarget: 'relay-hub',
    retryable: true,
  },
  PROXY_AUTH_FAILED: {
    title: '代理服务器鉴权失败',
    detail: '代理服务器拒绝了当前用户名或密码（407 / SOCKS5 认证错误）。',
    actionHint: '请在中转路由重新检查该渠道的代理凭据，或更新环境代理配置。',
    actionTarget: 'relay-hub',
    retryable: false,
  },
  UPSTREAM_RATE_LIMITED: {
    title: '上游请求触发限流（429）',
    detail: '当前 API Key 或账号达到上游每分钟请求数/令牌数上限。',
    actionHint: '请稍后重试，或在路由组中配置多个渠道以开启自动故障切换。',
    actionTarget: 'relay-hub',
    retryable: true,
  },
  UPSTREAM_OVERLOADED: {
    title: '上游模型服务繁忙过载',
    detail: '上游服务暂时无法处理新增请求（503 / overloaded）。',
    actionHint: '建议稍后重试或切换至备用模型渠道。',
    actionTarget: 'chat',
    retryable: true,
  },
  UPSTREAM_UNAVAILABLE: {
    title: '上游服务暂不可用（5xx）',
    detail: '上游网关返回 500/502/504 错误。',
    actionHint: '请确认上游 Endpoint 地址有效，必要时切换备用渠道。',
    actionTarget: 'relay-hub',
    retryable: true,
  },
  NETWORK_UNREACHABLE: {
    title: '网络连接不可达或超时',
    detail: '本地未能连接到目标主机，可能由于断网、DNS 失败或防火墙拦截。',
    actionHint: '请检查网络连接；若目标位于海外或内网，请核对代理与 NO_PROXY 设置。',
    actionTarget: 'connection',
    retryable: true,
  },
  WORKSPACE_NOT_AUTHORIZED: {
    title: '工作区目录未获授权',
    detail: '当前会话或目标目录不在已登记的可信工作区白名单内。',
    actionHint: '请在工作区选择器或「快速引导 -> 第三步」重新授权该目录。',
    actionTarget: 'workspace',
    retryable: false,
  },
  PATH_OUTSIDE_WORKSPACE: {
    title: '路径越界访问被拦截',
    detail: '请求的文件路径超出已授权工作区根目录范围（或涉及符号链接逃逸）。',
    actionHint: '请改用工作区相对路径，或仅在受控工作区内操作文件。',
    actionTarget: 'workspace',
    retryable: false,
  },
  PREIMAGE_CONFLICT: {
    title: '文件前像冲突（磁盘已更新）',
    detail: '保存或应用提案前文件内容已发生变化，系统已拦截写入以防覆盖他人/AI 改动。',
    actionHint: '请刷新当前文件查看最新内容，再合并草稿或重新生成提案。',
    actionTarget: 'workspace',
    retryable: false,
  },
  TARGET_NOT_FOUND: {
    title: '未找到匹配的编辑片段',
    detail: '补丁目标行或上下文与磁盘最新文件内容不匹配。',
    actionHint: '请刷新文件读取最新文本与 sha256 后重试。',
    actionTarget: 'workspace',
    retryable: false,
  },
  FILE_NOT_FOUND: {
    title: '目标文件或目录不存在',
    detail: '指定路径在当前工作区中找不到对应文件。',
    actionHint: '请在左侧文件树确认最新路径后重试。',
    actionTarget: 'workspace',
    retryable: false,
  },
  SAFE_MODE: {
    title: '扩展安全模式已开启',
    detail: '当前会话处于 Safe Mode，受限扩展、技能或临时命令执行已被锁定。',
    actionHint: '如需启用，请前往「扩展与能力」检查风险并解除安全模式。',
    actionTarget: 'extensions',
    retryable: false,
  },
  BRIDGE_UNAVAILABLE: {
    title: '桌面原生桥接不可用',
    detail: '当前运行在普通浏览器视图而非 Electron 桌面窗口，无法访问本机密钥库与系统对话框。',
    actionHint: '请在 Porta 桌面端中执行该操作，或改用 HTTP 服务模式。',
    actionTarget: 'connection',
    retryable: false,
  },
  CORE_UNAVAILABLE: {
    title: '核心后端服务未连接',
    detail: 'Porta Core 本地服务尚未就绪或已断开连接。',
    actionHint: '请点击左下角连接状态检查服务地址，或到「扩展/诊断」导出支持包查看启动日志。',
    actionTarget: 'connection',
    retryable: true,
  },
  CORE_RESTART_EXHAUSTED: {
    title: '核心进程自愈重启已达上限',
    detail: 'Core 后台进程在 60 秒内连续异常退出超过 3 次，系统已熔断停止继续重启。',
    actionHint: '请前往「扩展/诊断」导出完整支持包，排查脱敏日志中的崩溃原因后重启应用。',
    actionTarget: 'extensions',
    retryable: false,
  },
  DIAGNOSTIC_DIALOG_BUSY: {
    title: '诊断导出窗口正在打开中',
    detail: '已有一个诊断保存对话框等待用户确认。',
    actionHint: '请先完成或取消当前系统保存对话框。',
    actionTarget: 'extensions',
    retryable: true,
  },
  DIAGNOSTIC_SIZE_LIMIT: {
    title: '诊断包体积超出上限（2 MiB）',
    detail: '导出的诊断载荷超过最大限制。',
    actionHint: '请减少「最近诊断记录数」后再试。',
    actionTarget: 'extensions',
    retryable: false,
  },
  DIAGNOSTIC_JSON_REQUIRED: {
    title: '保存文件必须为 JSON 格式',
    detail: '所选输出文件路径缺少或未使用 .json 扩展名。',
    actionHint: '请重新选择以 .json 结尾的文件名。',
    actionTarget: 'extensions',
    retryable: true,
  },
  INVALID_REQUEST: {
    title: '请求格式或上下文无效',
    detail: '传入接口的参数或当前会话上下文未通过格式校验。',
    actionHint: '请确认输入内容完整并刷新页面后重试。',
    actionTarget: 'extensions',
    retryable: false,
  },
  DIAGNOSTIC_EXPORT_FAILED: {
    title: '诊断包导出失败',
    detail: '无法写入选定的诊断 JSON 文件。',
    actionHint: '请确认目标目录可写且磁盘空间充足，然后重试。',
    actionTarget: 'extensions',
    retryable: true,
  },
  SUPPORT_BUNDLE_BUSY: {
    title: '支持包导出正在进行中',
    detail: '已有一个支持包保存对话框处于打开状态。',
    actionHint: '请先完成当前保存对话框再发起下一次导出。',
    actionTarget: 'extensions',
    retryable: true,
  },
  SUPPORT_BUNDLE_EXPORT_FAILED: {
    title: '完整支持包导出失败',
    detail: '打包脱敏运行日志与诊断数据时发生 I/O 或校验异常。',
    actionHint: '请更换可写保存路径重试，或确保工作区会话有效。',
    actionTarget: 'extensions',
    retryable: true,
  },
  PICKER_BUSY: {
    title: '目录选择窗口正在打开中',
    detail: '系统目录选择器已处于打开状态。',
    actionHint: '请完成或取消当前选择窗口。',
    actionTarget: 'workspace',
    retryable: true,
  },
  INVALID_INPUT: {
    title: '请求参数格式不合法',
    detail: '输入内容未通过校验，可能存在缺失字段或超出允许范围的值。',
    actionHint: '请检查输入项格式与边界值后重试。',
    retryable: false,
  },
  SESSION_BUSY: {
    title: '当前会话正在运行另一回合',
    detail: '上一条请求或审批流仍在执行中，系统暂不并行发起冲突回合。',
    actionHint: '请等待当前回复完成、先点击停止，或将消息加入排队发送。',
    actionTarget: 'chat',
    retryable: true,
  },
  NO_AVAILABLE_CHANNEL: {
    title: '当前无可用模型渠道',
    detail: '匹配的渠道可能均处于停用、冷却或超预算状态。',
    actionHint: '请在中转路由检查渠道状态、冷却倒计时及备用路由组。',
    actionTarget: 'relay-hub',
    retryable: true,
  },
  TTFT_TIMEOUT: {
    title: '等待模型首字输出超时（TTFT）',
    detail: '已连上上游服务但超过首字等待时限仍未收到有效响应片段。',
    actionHint: '建议重试或切换响应更快的模型与备用代理节点。',
    actionTarget: 'relay-hub',
    retryable: true,
  },
  IDLE_TIMEOUT: {
    title: '流式输出中途停滞超时',
    detail: '上游生成在超过空闲超时后停止推送后续分片。',
    actionHint: '请重试本轮对话或在中转路由调大流式空闲超时配置。',
    actionTarget: 'chat',
    retryable: true,
  },
  TOTAL_TIMEOUT: {
    title: '本轮请求总耗时超出上限',
    detail: '完整模型请求耗时超出单轮全局预算时限。',
    actionHint: '建议精简上下文提示词后重试，或切换更快的模型渠道。',
    actionTarget: 'chat',
    retryable: true,
  },
  BUDGET_HARD_STOP: {
    title: '触发硬性预算停机保护',
    detail: '累计费用或单次限制已达 Switchboard 设定的硬停止阈值。',
    actionHint: '请在中转路由核对每日消费限额并解除硬停限制。',
    actionTarget: 'relay-hub',
    retryable: false,
  },
  BUDGET_IN_FLIGHT: {
    title: '在途请求并发配额已满',
    detail: '同一时段正在出网扣费的并发请求数量已达到受控配额。',
    actionHint: '请等待在途请求完成后重试，或在中转路由提高并发配额。',
    actionTarget: 'relay-hub',
    retryable: true,
  },
  STREAM_TOO_LARGE: {
    title: '上游单轮输出体积超出安全上限',
    detail: 'SSE 响应帧累计大小超出防护阈值，连接已被安全终止。',
    actionHint: '请缩小单次生成长度或拆分提示任务。',
    actionTarget: 'chat',
    retryable: false,
  },
  CREDENTIAL_UNAVAILABLE: {
    title: '无法读取渠道 API 密钥',
    detail: '受管凭据引用在本机 DPAPI 密钥库或环境变量中缺失。',
    actionHint: '请前往「中转路由」重新加密写入该渠道的 API 密钥。',
    actionTarget: 'relay-hub',
    retryable: false,
  },
  PROVIDER_UNREACHABLE: {
    title: '模型服务端点不可达',
    detail: 'DNS 解析失败、连接被拒或上游服务未能响应连接。',
    actionHint: '请核对 Base URL、本机网络或渠道代理配置后重试。',
    actionTarget: 'relay-hub',
    retryable: true,
  },
  INVALID_PROXY: {
    title: '代理地址配置格式无效',
    detail: 'proxyUrl 或代理环境变量语法不正确或包含不支持的协议/参数。',
    actionHint: '请在中转路由或环境变量中使用 http/https/socks5/socks5h://host:port 格式。',
    actionTarget: 'relay-hub',
    retryable: false,
  },
  REDIRECT_DENIED: {
    title: '上游返回不安全的 HTTP 重定向',
    detail: '为防止凭据跟随跳转到未知域名，安全传输层拦截了 3xx 重定向。',
    actionHint: '请将渠道 Base URL 更新为最终直连地址而非短链/跳转地址。',
    actionTarget: 'relay-hub',
    retryable: false,
  },
  DAEMON_RESTART: {
    title: '后台核心服务发生重启',
    detail: '此前运行中的回合因 Core 进程重启或自愈而中断。',
    actionHint: '可重新发送当前消息；若频繁中断请在「扩展/诊断」导出支持包。',
    actionTarget: 'extensions',
    retryable: true,
  },
  WEB_FETCH_PRIVATE_BLOCKED: {
    title: '目标网址触发私网与回环安全拦截',
    detail: '受控 web_fetch 禁止访问 localhost、内网 IP、元数据地址及非公开 HTTP/HTTPS 端点。',
    actionHint: '请改用公开可访问的网页 URL；内部仓文件请直接使用 read_file 或知识库目录索引。',
    actionTarget: 'extensions',
    retryable: false,
  },
  WEB_FETCH_UNSUPPORTED_TYPE: {
    title: '不支持的网页响应内容类型',
    detail: '目标 URL 返回了图片、音视频或二进制流，非可提取的网页/文档格式。',
    actionHint: '仅支持 HTML、Markdown、纯文本、JSON、XML 与有界 PDF 链接。',
    actionTarget: 'extensions',
    retryable: false,
  },
  WEB_FETCH_TOO_LARGE: {
    title: '网页或远端 PDF 体积超出安全上限',
    detail: '单次抓取原始响应超过内存防护配额（HTML/文本 2 MiB，远端 PDF 6 MiB）。',
    actionHint: '请改为具体子章节页面 URL 或将文档下载至工作区按目录分片索引。',
    actionTarget: 'extensions',
    retryable: false,
  },
  WEB_FETCH_REDIRECT_LIMIT: {
    title: '网页重定向次数超出上限或协议降级被拒',
    detail: '目标链接连续重定向超过 3 跳，或尝试从 HTTPS 降级跳转到明文 HTTP。',
    actionHint: '请直接使用最终目标网页的规范 HTTPS 地址重试。',
    actionTarget: 'extensions',
    retryable: false,
  },
  WEB_FETCH_UNAVAILABLE: {
    title: '受控网页抓取通道当前不可用',
    detail: '未启用 web_fetch 通道或当前工作区处于 Safe Mode 离线隔离状态。',
    actionHint: '若需抓取外部公开文档，请先关闭 Safe Mode 并检查网络连接与代理配置。',
    actionTarget: 'extensions',
    retryable: true,
  },
  DOCUMENT_PARSE_FAILED: {
    title: '本地富文档解析失败',
    detail: 'PDF / DOCX / XLSX / PPTX 文档结构损坏、受密码保护或缺少可读文本层。',
    actionHint: '请确认文档未加密损坏，若是纯扫描图片 PDF 请先进行 OCR 后再导入。',
    actionTarget: 'chat',
    retryable: false,
  },
  DOCUMENT_TOO_LARGE: {
    title: '本地文档超出单文件体积上限',
    detail: '富文档解析器单文件限额为 8 MiB，以防止超大文件阻塞桌面进程。',
    actionHint: '请拆分章节或导出为轻量 Markdown/CSV 后再挂载或建档。',
    actionTarget: 'chat',
    retryable: false,
  },
  DOCUMENT_UNSUPPORTED_FORMAT: {
    title: '不支持的文档扩展名',
    detail: '当前支持 .md/.txt/.json/.csv/.tsv/.log/.html/.pdf/.docx/.xlsx/.pptx 格式。',
    actionHint: '请将文件转换或另存为上述开放文本/文档格式后重试。',
    actionTarget: 'chat',
    retryable: false,
  },
  ZIP_BOMB_REJECTED: {
    title: '文档归档压缩包触发安全边界拦截',
    detail: 'OOXML 压缩包检测到目录穿越、条目超限或异常高压缩比（>100x）。',
    actionHint: '请使用办公软件重新另存为标准文档后重试，切勿解析来源不明的恶意压缩包。',
    actionTarget: 'chat',
    retryable: false,
  },
};

function sanitizeText(raw: string): string {
  const scrubbed = raw
    .replace(/([a-z][a-z0-9+.-]*:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, '$1***@')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED:TOKEN]')
    .replace(/\b(Basic\s+)[A-Za-z0-9+/=]{6,}/gi, '$1[REDACTED:TOKEN]')
    .replace(/\b(HLHAYA_PORTA_[A-Z0-9_]*(?:TOKEN|KEY|SECRET|PASS)[A-Z0-9_]*\s*=\s*)[^\s"'`]+/g, '$1[REDACTED:PORTA_SECRET]');
  const safe = redactSecrets(scrubbed).text.replace(/\s+/g, ' ').trim();
  return safe.length > 260 ? `${safe.slice(0, 257)}...` : safe;
}

export function extractPortaErrorCode(err: unknown): string | undefined {
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code: unknown }).code === 'string') {
    const direct = (err as { code: string }).code.trim().toUpperCase();
    if (direct && CATALOG[direct]) return direct;
  }

  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : err && typeof err === 'object' && 'message' in err && typeof (err as { message: unknown }).message === 'string'
          ? (err as { message: string }).message
          : String(err ?? '');

  // [CODE] or IPC wrapper `Error invoking remote method 'porta:...': Error: CODE`
  const bracketMatch = rawMsg.match(/\[([A-Z][A-Z0-9_]{2,48})\]/);
  if (bracketMatch?.[1] && CATALOG[bracketMatch[1]]) return bracketMatch[1];

  const tailCodeMatch = rawMsg.match(/(?:^|:\s*|Error:\s*)([A-Z][A-Z0-9_]{2,48})(?:\b|$)/g);
  if (tailCodeMatch) {
    for (let i = tailCodeMatch.length - 1; i >= 0; i--) {
      const token = tailCodeMatch[i].replace(/^[:\s]*Error:\s*/i, '').replace(/^[:\s]+/, '').trim();
      if (CATALOG[token]) return token;
    }
  }

  const upstreamHttpMatch = rawMsg.match(/UPSTREAM_HTTP_(\d{3})/);
  if (upstreamHttpMatch?.[1]) {
    const code = Number(upstreamHttpMatch[1]);
    if (code === 429) return 'UPSTREAM_RATE_LIMITED';
    if (code === 503) return 'UPSTREAM_OVERLOADED';
    if (code === 500 || code === 502 || code === 504) return 'UPSTREAM_UNAVAILABLE';
    if (code === 401 || code === 403) return 'INVALID_API_KEY';
  }

  // Known Node / network / HTTP signatures
  if (/\b(?:ECONNREFUSED|ENOTFOUND|ECONNRESET|EHOSTUNREACH|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT)\b/i.test(rawMsg)) {
    return /localhost|127\.0\.0\.1|::1/i.test(rawMsg) && /ECONNREFUSED/i.test(rawMsg)
      ? 'CORE_UNAVAILABLE'
      : 'NETWORK_UNREACHABLE';
  }
  if (/proxy/i.test(rawMsg) && /(?<!\d)407(?![\da-zA-Z])|auth/i.test(rawMsg)) return 'PROXY_AUTH_FAILED';
  if (/proxy|CONNECT tunnel|SOCKS5/i.test(rawMsg)) return 'PROXY_CONNECT_FAILED';
  if (/(?<!\d)429(?![\da-zA-Z])|rate[ _-]?limit/i.test(rawMsg)) return 'UPSTREAM_RATE_LIMITED';
  if (/(?<!\d)503(?![\da-zA-Z])|overloaded/i.test(rawMsg)) return 'UPSTREAM_OVERLOADED';
  if (/(?<!\d)(?:500|502|504)(?![\da-zA-Z])/.test(rawMsg)) return 'UPSTREAM_UNAVAILABLE';
  if (/(?<!\d)(?:401|403)(?![\da-zA-Z])|invalid[_ ]api[_ ]key/i.test(rawMsg)) return 'INVALID_API_KEY';
  if (/ENOENT|no such file/i.test(rawMsg)) return 'FILE_NOT_FOUND';
  if (/core.*exhausted|restart budget/i.test(rawMsg)) return 'CORE_RESTART_EXHAUSTED';
  return undefined;
}

/**
 * 将底层异常或机器错误码转换为用户可理解的中文归因与可点击引导建议，兜底输出始终经过凭据脱敏。
 */
export function describePortaError(err: unknown): PortaErrorInfo {
  const code = extractPortaErrorCode(err);
  if (code && CATALOG[code]) {
    const tpl = CATALOG[code];
    return {
      code,
      title: tpl.title,
      detail: tpl.detail,
      actionHint: tpl.actionHint,
      actionTarget: tpl.actionTarget,
      retryable: tpl.retryable,
    };
  }
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : err && typeof err === 'object' && 'message' in err
          ? String((err as { message: unknown }).message)
          : String(err ?? '未知错误');
  const safeDetail = sanitizeText(raw) || '操作未能完成，请重试或导出支持包排查。';
  return {
    code: 'UNKNOWN_ERROR',
    title: '操作执行异常',
    detail: safeDetail,
    actionHint: '可重试当前操作；若问题持续，请前往「扩展/诊断」导出支持包查看详细脱敏日志。',
    actionTarget: 'extensions',
    retryable: true,
  };
}
