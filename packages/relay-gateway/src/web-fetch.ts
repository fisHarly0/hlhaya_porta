import { isIP } from 'node:net';
import { extractReadableHtml, redactSecrets } from '@hlhaya-porta/contracts';
import { fetchRelay, isPrivateHostname, isPublicIpAddress } from './preset-network.js';
import { PresetFault } from './preset-types.js';

export class WebFetchFault extends Error {
  constructor(
    readonly code: string,
    readonly httpStatus?: number,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export interface WebFetchOptions {
  maxBytes?: number;
  maxChars?: number;
  timeoutMs?: number;
  proxyUrl?: string;
  signal?: AbortSignal;
  allowLoopbackForTests?: boolean;
}

export interface WebFetchResult {
  finalUrl: string;
  status: number;
  contentType: string;
  title: string;
  markdown: string;
  bytesRead: number;
  truncated: boolean;
  rawPdfBytes?: Uint8Array;
  warning?: string;
}

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const MAX_PDF_BYTES = 6 * 1024 * 1024;
const DEFAULT_MAX_CHARS = 24_000;
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 3;

function isLoopbackHost(hostname: string): boolean {
  const bare = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return bare === 'localhost' || bare === '127.0.0.1' || bare === '::1';
}

export function validateWebFetchUrl(rawUrl: string, allowLoopbackForTests = false): URL {
  if (
    typeof rawUrl !== 'string' ||
    rawUrl.length === 0 ||
    rawUrl.length > 2048 ||
    rawUrl.trim() !== rawUrl ||
    /[\\\u0000-\u0020\u007f]/.test(rawUrl)
  ) {
    throw new WebFetchFault('INVALID_ENDPOINT', undefined, 'URL 格式不合法或包含非法控制字符');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new WebFetchFault('INVALID_ENDPOINT', undefined, 'URL 解析失败');
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
    throw new WebFetchFault('WEB_FETCH_PRIVATE_BLOCKED', undefined, '仅允许不带凭据的公开 http/https URL');
  }
  parsed.hash = '';
  if (allowLoopbackForTests && isLoopbackHost(parsed.hostname)) {
    return parsed;
  }
  const bare = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isPrivateHostname(parsed.hostname) || (isIP(bare) !== 0 && !isPublicIpAddress(bare))) {
    throw new WebFetchFault('WEB_FETCH_PRIVATE_BLOCKED', undefined, `拒绝访问内网/本地地址: ${parsed.hostname}`);
  }
  return parsed;
}

function detectHtmlCharset(headerCharset: string | undefined, previewAscii: string): string {
  const metaMatch =
    /<meta[^>]+charset\s*=\s*["']?\s*([a-zA-Z0-9_-]+)/i.exec(previewAscii) ??
    /<meta[^>]+content\s*=\s*["'][^"']*charset=([a-zA-Z0-9_-]+)/i.exec(previewAscii);
  const candidate = (headerCharset || metaMatch?.[1] || 'utf-8').trim().toLowerCase();
  if (candidate === 'gb2312' || candidate === 'gbk' || candidate === 'gb18030') return 'gb18030';
  if (candidate === 'utf8' || candidate === 'utf-8') return 'utf-8';
  return candidate;
}

function decodeHtmlBytes(bytes: Buffer, contentType: string): string {
  const charsetMatch = /charset\s*=\s*["']?([^;\s"']+)/i.exec(contentType);
  const preview = bytes.subarray(0, 2048).toString('latin1');
  const label = detectHtmlCharset(charsetMatch?.[1], preview);
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

async function readBoundedBody(
  body: ReadableStream<Uint8Array>,
  limit: number,
  hardLimitError: boolean,
): Promise<{ bytes: Buffer; truncated: boolean }> {
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (total + value.byteLength > limit) {
        if (hardLimitError) {
          throw new WebFetchFault('WEB_FETCH_TOO_LARGE');
        }
        const remaining = limit - total;
        if (remaining > 0) chunks.push(Buffer.from(value.subarray(0, remaining)));
        total = limit;
        truncated = true;
        break;
      }
      chunks.push(Buffer.from(value));
      total += value.byteLength;
    }
    return { bytes: Buffer.concat(chunks), truncated };
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function mapRelayError(err: unknown): WebFetchFault {
  if (err instanceof WebFetchFault) return err;
  if (err instanceof PresetFault) {
    if (err.code === 'PRIVATE_ENDPOINT') return new WebFetchFault('WEB_FETCH_PRIVATE_BLOCKED', undefined, err.message);
    if (err.code === 'REDIRECT_DENIED') return new WebFetchFault('WEB_FETCH_REDIRECT_LIMIT', undefined, err.message);
    if (err.code === 'REQUEST_CANCELLED') return new WebFetchFault('CANCELLED', undefined, err.message);
    if (err.code === 'PROXY_AUTH_FAILED' || err.code === 'PROXY_CONNECT_FAILED' || err.code === 'INVALID_PROXY') {
      return new WebFetchFault(err.code, undefined, err.message);
    }
  }
  return new WebFetchFault('WEB_FETCH_UNAVAILABLE', undefined, err instanceof Error ? err.message : String(err));
}

/**
 * 受控网页抓取：每跳重定向校验 SSRF 边界，限制载荷体积并将 HTML/文本规范为只读 Markdown。
 */
export async function fetchWebPage(rawUrl: string, options: WebFetchOptions = {}): Promise<WebFetchResult> {
  const allowLoopback = Boolean(options.allowLoopbackForTests);
  const maxBytes = Math.min(4 * 1024 * 1024, Math.max(16 * 1024, options.maxBytes ?? DEFAULT_MAX_BYTES));
  const maxChars = Math.min(46_000, Math.max(500, options.maxChars ?? DEFAULT_MAX_CHARS));
  const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(1000, options.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;

  let current = validateWebFetchUrl(rawUrl, allowLoopback);
  let res: Response | undefined;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    try {
      res = await fetchRelay(
        current.href,
        {
          method: 'GET',
          headers: {
            accept: 'text/html,application/xhtml+xml,text/markdown,text/plain,application/json,application/pdf;q=0.8',
            'accept-encoding': 'gzip, deflate, br',
            'user-agent': 'hlhaya-porta/3.1 (+local-agent-web-fetch)',
          },
          proxyUrl: options.proxyUrl,
          signal,
          allowPublicHttp: !(allowLoopback && isLoopbackHost(current.hostname)),
          allowRedirectResponse: true,
          decompressManaged: true,
        },
        !(allowLoopback && isLoopbackHost(current.hostname)),
      );
    } catch (err) {
      throw mapRelayError(err);
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!location || hop >= MAX_REDIRECTS) {
        throw new WebFetchFault('WEB_FETCH_REDIRECT_LIMIT', res.status);
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(location, current);
      } catch {
        throw new WebFetchFault('WEB_FETCH_REDIRECT_LIMIT', res.status);
      }
      if (!allowLoopback && current.protocol === 'https:' && nextUrl.protocol !== 'https:') {
        throw new WebFetchFault('WEB_FETCH_REDIRECT_LIMIT', res.status, '拒绝 HTTPS 降级至 HTTP');
      }
      current = validateWebFetchUrl(nextUrl.href, allowLoopback);
      continue;
    }
    break;
  }

  if (!res) throw new WebFetchFault('WEB_FETCH_UNAVAILABLE');
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new WebFetchFault(`UPSTREAM_HTTP_${res.status}`, res.status);
  }
  if (!res.body) {
    return {
      finalUrl: current.href,
      status: res.status,
      contentType: 'text/plain',
      title: current.href,
      markdown: '',
      bytesRead: 0,
      truncated: false,
    };
  }

  const rawContentType = res.headers.get('content-type') ?? 'text/html; charset=utf-8';
  const mime = rawContentType.split(';')[0]?.trim().toLowerCase() ?? 'text/plain';

  if (mime === 'application/pdf') {
    let bytes: Buffer;
    try {
      ({ bytes } = await readBoundedBody(res.body, MAX_PDF_BYTES, true));
    } catch (err) {
      throw mapRelayError(err);
    }
    let pdfTitle = current.hostname;
    try {
      pdfTitle = decodeURIComponent(current.pathname.split('/').pop() || current.hostname);
    } catch {
      pdfTitle = current.pathname.split('/').pop() || current.hostname;
    }
    return {
      finalUrl: current.href,
      status: res.status,
      contentType: mime,
      title: pdfTitle,
      markdown: '',
      bytesRead: bytes.byteLength,
      truncated: false,
      rawPdfBytes: new Uint8Array(bytes),
    };
  }

  const allowedTextMimes = new Set([
    'text/html',
    'application/xhtml+xml',
    'text/plain',
    'text/markdown',
    'text/x-markdown',
    'application/json',
    'text/xml',
    'application/xml',
  ]);
  if (!allowedTextMimes.has(mime)) {
    await res.body.cancel().catch(() => {});
    throw new WebFetchFault('WEB_FETCH_UNSUPPORTED_TYPE', res.status, `不支持的响应类型: ${mime}`);
  }

  let bytes: Buffer;
  let bytesTruncated: boolean;
  try {
    ({ bytes, truncated: bytesTruncated } = await readBoundedBody(res.body, maxBytes, false));
  } catch (err) {
    throw mapRelayError(err);
  }
  let title = current.href;
  let markdown = '';

  if (mime === 'text/html' || mime === 'application/xhtml+xml') {
    const html = decodeHtmlBytes(bytes, rawContentType);
    const extracted = extractReadableHtml(html, current.href);
    title = extracted.title;
    markdown = extracted.markdown;
  } else if (mime === 'application/json') {
    const rawText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    try {
      markdown = `\`\`\`json\n${JSON.stringify(JSON.parse(rawText), null, 2)}\n\`\`\``;
    } catch {
      markdown = rawText;
    }
  } else {
    markdown = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }

  const scrubbedTitle = redactSecrets(title).text.slice(0, 200);
  let scrubbedMd = redactSecrets(markdown).text;
  let charTruncated = false;
  if (scrubbedMd.length > maxChars) {
    scrubbedMd = `${scrubbedMd.slice(0, maxChars)}\n\n[... 网页正文已截断至 ${maxChars} 字符 ...]`;
    charTruncated = true;
  }

  return {
    finalUrl: current.href,
    status: res.status,
    contentType: mime,
    title: scrubbedTitle,
    markdown: scrubbedMd,
    bytesRead: bytes.byteLength,
    truncated: bytesTruncated || charTruncated,
  };
}
