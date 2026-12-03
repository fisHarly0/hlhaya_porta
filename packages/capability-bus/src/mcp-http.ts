import { createParser } from 'eventsource-parser';
import { CapabilityFault, requireOk } from './file-data.js';
import { maxMessageBytes, protocolVersion, type McpTransport, type RpcFrame } from './mcp-config.js';

function responseValue(data: unknown, id: number): { value: unknown } | undefined {
  for (const frame of Array.isArray(data) ? data : [data]) {
    requireOk(frame && typeof frame === 'object' && frame.jsonrpc === '2.0', 'MCP_PROTOCOL');
    if (frame.method !== undefined || frame.id !== id) continue;
    requireOk(Object.hasOwn(frame, 'result') && !Object.hasOwn(frame, 'error'), 'MCP_CALL_FAILED');
    return { value: frame.result };
  }
}
async function receive(res: Response, id: number) {
  const contentType = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  const sse = contentType === 'text/event-stream';
  requireOk((sse || contentType === 'application/json') && res.body, 'MCP_PROTOCOL');
  const reader = res.body.getReader();
  const decode = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0,
    text = '',
    endsInCR = false,
    found: { value: unknown } | undefined;
  const parser = sse
    ? createParser({
        onEvent(event) {
          if (!found) found = responseValue(JSON.parse(event.data), id);
        },
      })
    : undefined;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      bytes += value?.byteLength ?? 0;
      requireOk(bytes <= maxMessageBytes, 'MCP_OUTPUT_LIMIT');
      const chunk = decode.decode(value, { stream: !done });
      if (parser) {
        if (chunk) endsInCR = chunk.endsWith('\r');
        // SSE 允许单独 CR。解析器在块尾等候可选 LF，只有 EOF 才能确认它已结束。
        parser.feed(done && endsInCR ? chunk + '\n' : chunk);
        if (found) return found.value;
      } else text += chunk;
      if (done) break;
    }
    if (!sse) {
      const found = responseValue(JSON.parse(text), id);
      if (found) return found.value;
    }
    throw new CapabilityFault('MCP_NO_RESPONSE');
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
export class HttpMcp implements McpTransport {
  private version: string = protocolVersion;
  negotiate(version: string) {
    this.version = version;
  }
  private lifetime = new AbortController();
  private session?: string;
  private closing?: Promise<void>;
  get closed() {
    return this.lifetime.signal.aborted;
  }
  constructor(private endpoint: string) {}
  async exchange(frame: RpcFrame, signal: AbortSignal): Promise<unknown> {
    const headers: Record<string, string> = {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'mcp-protocol-version': this.version,
    };
    if (this.session) headers['mcp-session-id'] = this.session;
    const body = JSON.stringify(frame);
    requireOk(Buffer.byteLength(body) <= maxMessageBytes, 'MCP_INPUT_LIMIT');
    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers,
      body,
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.any([signal, this.lifetime.signal]),
    });
    try {
      requireOk(res.ok, 'MCP_HTTP_ERROR');
      if (frame.method === 'initialize') {
        const session = res.headers.get('mcp-session-id');
        requireOk(session === null || /^[\x21-\x7e]{1,256}$/.test(session), 'MCP_PROTOCOL');
        if (session) this.session = session;
      }
      if (frame.id === undefined) {
        requireOk(res.status === 202, 'MCP_PROTOCOL');
        return;
      }
      return await receive(res, frame.id);
    } finally {
      await res.body?.cancel().catch(() => {});
    }
  }
  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.lifetime.abort();
    const session = this.session;
    this.closing = (async () => {
      if (session) {
        try {
          const r = await fetch(this.endpoint, {
            method: 'DELETE',
            redirect: 'error',
            credentials: 'omit',
            headers: { 'mcp-session-id': session, 'mcp-protocol-version': this.version },
            signal: AbortSignal.timeout(1500),
          });
          await r.body?.cancel();
        } catch {
          /* Core has released its local requests even when the registered endpoint is down. */
        }
      }
    })();
    return this.closing;
  }
}
