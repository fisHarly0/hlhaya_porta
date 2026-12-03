import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import type { RelayProtocol, RelayAttemptTelemetry, ReasoningEffort } from '@hlhaya-porta/contracts';
import { clientInput, ClientOutput, type RelayGateway } from '@hlhaya-porta/relay-gateway';
type Entry = { id: string; supportedReasoningLevels: ReasoningEffort[] };
type Services = { gateway: RelayGateway; token(): string; models(): Entry[]; log(t: RelayAttemptTelemetry): void };
const hash = (s: string) => createHash('sha256').update(s).digest();
const reject = (status: number, code: string): never => {
  throw Object.assign(new Error(code), { status, code });
};
const json = (res: ServerResponse, n: number, x: unknown) => {
  res.writeHead(n, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(x));
};
async function body(req: IncomingMessage) {
  const parts: Buffer[] = [];
  let n = 0;
  for await (const p of req) {
    n += p.length;
    if (n > 1024 * 1024) return reject(413, 'BODY_TOO_LARGE');
    parts.push(p);
  }
  try {
    const x: unknown = JSON.parse(Buffer.concat(parts).toString());
    if (x && typeof x === 'object' && !Array.isArray(x)) return x as Record<string, unknown>;
  } catch {}
  return reject(400, 'INVALID_JSON');
}
function route(path: string): { protocol: RelayProtocol; model?: string; stream?: boolean; count?: boolean } {
  if (path === '/v1/chat/completions') return { protocol: 'openai-chat' };
  if (path === '/v1/responses') return { protocol: 'openai-responses' };
  if (path === '/v1/messages' || path === '/v1/messages/count_tokens')
    return { protocol: 'anthropic-messages', count: path.endsWith('count_tokens') };
  const m = /^\/v1beta\/models\/(.+):(streamGenerateContent|generateContent)$/.exec(path);
  if (m) {
    try {
      return {
        protocol: 'gemini-native',
        model: decodeURIComponent(m[1]!),
        stream: m[2] === 'streamGenerateContent',
      };
    } catch {
      return reject(400, 'INVALID_MODEL');
    }
  }
  return reject(404, 'NOT_FOUND');
}
export async function listenInference(s: Services, port: number) {
  const jobs = new Map<AbortController, Promise<void>>();
  let origin = '',
    stopping = false;
  async function handle(req: IncomingMessage, res: ServerResponse, c: AbortController) {
    if (stopping) return reject(503, 'SHUTTING_DOWN');
    const url = new URL(req.url ?? '/', origin);
    if (req.headers.host !== new URL(origin).host || url.origin !== origin || req.headers.origin !== undefined)
      return reject(403, 'FORBIDDEN');
    const bearer = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1],
      supplied = [bearer, req.headers['x-api-key'], url.searchParams.get('key')].filter((x) => x != null);
    if (
      supplied.length !== 1 ||
      typeof supplied[0] !== 'string' ||
      !timingSafeEqual(hash(supplied[0]), hash(s.token()))
    )
      return reject(401, 'UNAUTHORIZED');
    if (req.method === 'GET' && ['/v1/models', '/v1beta/models'].includes(url.pathname)) {
      const models = s.models();
      return json(
        res,
        200,
        url.pathname.startsWith('/v1beta')
          ? {
              models: models.map((m) => ({
                name: 'models/' + m.id,
                displayName: m.id,
                supportedGenerationMethods: ['generateContent', 'streamGenerateContent'],
                supported_reasoning_levels: m.supportedReasoningLevels,
              })),
            }
          : {
              object: 'list',
              data: models.map((m) => ({
                id: m.id,
                object: 'model',
                owned_by: 'porta',
                supported_reasoning_levels: m.supportedReasoningLevels,
              })),
            },
      );
    }
    if (req.method !== 'POST') return reject(404, 'NOT_FOUND');
    const target = route(url.pathname),
      p = target.protocol,
      b = await body(req),
      model = target.model ?? b.model;
    const entry = s.models().find((m) => m.id === model);
    if (!entry) return reject(404, 'MODEL_NOT_AVAILABLE');
    const reqSession = req.headers['x-session-id'] ?? req.headers['session_id'];
    let input;
    try {
      input = clientInput(p, entry.id, b, typeof reqSession === 'string' ? reqSession : undefined);
    } catch {
      return reject(400, 'INVALID_INFERENCE_INPUT');
    }
    if (input.effort && !entry.supportedReasoningLevels.includes(input.effort))
      return reject(400, 'UNSUPPORTED_EFFORT');
    if (target.count) {
      // 跨协议没有可复用的厂商分词器，明确标注本地估算，避免触发计费推理。
      res.setHeader('X-Porta-Token-Count', 'estimate');
      return json(res, 200, {
        input_tokens: Math.ceil(
          Buffer.byteLength(
            JSON.stringify([input.staticSystemPrefix, input.messages.map((m) => [m.role, m.parts]), input.tools]),
          ) / 4,
        ),
      });
    }
    const match = s.gateway.catalog().find((m) => m.model === model);
    if (!match) return reject(404, 'MODEL_NOT_AVAILABLE');
    if (!model?.toString().startsWith('group/')) {
      input.strictPin = true;
      input.preferredChannelId = match.channelId;
      input.pinnedUpstreamModel = s.gateway.resolvePin(match.channelId, entry.id);
    }
    const stream = target.stream ?? b.stream === true;
    let backpressure = false;
    const writer = new ClientOutput(p, entry.id, (event, data) => {
      if (!stream) return;
      if (!res.headersSent)
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      backpressure =
        !res.write(
          (event ? 'event: ' + event + '\n' : '') +
            'data: ' +
            (typeof data === 'string' ? data : JSON.stringify(data)) +
            '\n\n',
        ) || backpressure;
    });
    try {
      await s.gateway.invoke(input, {
        signal: c.signal,
        beforeSend: () => c.signal.throwIfAborted(),
        onDispatch: s.log,
        onAttempt: s.log,
        onEvent: async (e) => {
          if (e.type === 'channel_selected')
            writer.source = s.gateway.describeChannels().find((c) => c.id === e.channelId)?.protocol;
          writer.push(e);
          if (backpressure) {
            backpressure = false;
            await once(res, 'drain', { signal: c.signal });
          }
        },
      });
      if (stream) res.end();
      else json(res, 200, writer.result());
    } catch (err) {
      if (c.signal.aborted || res.destroyed) return;
      const code = (err as { code?: unknown })?.code;
      if (!res.headersSent && (code === 'BUDGET_HARD_STOP' || code === 'BUDGET_IN_FLIGHT')) return reject(429, code);
      if (!res.headersSent) return reject(502, 'UPSTREAM_UNAVAILABLE');
      res.end('event: error\ndata: {"type":"error","error":{"message":"UPSTREAM_INTERRUPTED"}}\n\n');
    }
  }
  const server = createServer((req, res) => {
    const c = new AbortController();
    res.once('close', () => c.abort());
    const job = handle(req, res, c)
      .catch((e: { status?: number; code?: string }) => {
        if (!res.headersSent && !res.destroyed)
          json(res, e.status ?? 500, { error: { message: e.status ? e.code : 'INTERNAL_ERROR' } });
      })
      .finally(() => jobs.delete(c));
    jobs.set(c, job);
  });
  server.requestTimeout = 30000;
  server.headersTimeout = 10000;
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', fail);
      ok();
    });
  });
  const a = server.address();
  if (!a || typeof a === 'string') throw Error('Invalid inference listener');
  origin = 'http://127.0.0.1:' + a.port;
  return {
    origin,
    port: a.port,
    async close() {
      stopping = true;
      const ended = new Promise<void>((r) => server.close(() => r()));
      for (const c of jobs.keys()) c.abort();
      server.closeAllConnections();
      await ended;
      await Promise.allSettled(jobs.values());
    },
  };
}
