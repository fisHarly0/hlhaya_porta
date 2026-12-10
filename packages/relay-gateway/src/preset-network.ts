import { lookup } from 'node:dns/promises';
import { BlockList, isIP, type Socket } from 'node:net';
import { Agent as HttpAgent, request as requestHttp } from 'node:http';
import { Agent as HttpsAgent, request as requestHttps } from 'node:https';
import type { TLSSocket } from 'node:tls';
import { createGunzip, createBrotliDecompress, createInflate } from 'node:zlib';
import { Readable } from 'node:stream';
import { assertPreset, PresetFault, type PresetEndpoints } from './preset-types.js';
import { openProxiedConnection, resolveProxyUrl } from './proxy-transport.js';

const excluded = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.31.196.0', 24],
  ['192.52.193.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['192.175.48.0', 24],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
  ['168.63.129.16', 32],
] as const)
  excluded.addSubnet(address, bits, 'ipv4');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
for (const [address, bits] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
  ['2620:4f:8000::', 48],
] as const)
  excluded.addSubnet(address, bits, 'ipv6');
export function isPublicIpAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !excluded.check(address, 'ipv4');
  return family === 6 && globalV6.check(address, 'ipv6') && !excluded.check(address, 'ipv6');
}
const publicAddress = isPublicIpAddress;
export function isPrivateHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || localName(hostname.toLowerCase())) return true;
  if (
    host.endsWith('.') ||
    /(^|\.)(?:localhost|local|internal|lan|home|test|invalid)$/.test(host)
  ) {
    return true;
  }
  return isIP(host) ? !isPublicIpAddress(host) : !host.includes('.');
}
export function verifiedAddress(results: readonly { address: string }[]): string {
  assertPreset(results.length > 0 && results.every((r) => publicAddress(r.address)), 'PRIVATE_ENDPOINT');
  return results[0].address;
}
function localName(host: string) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(host);
}
export function presetUrl(raw: string, allowQuery = false): URL {
  assertPreset(
    typeof raw === 'string' && raw.length <= 2048 && raw.trim() === raw && !/[\\\u0000-\u0020\u007f]/.test(raw),
    'INVALID_ENDPOINT',
  );
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new PresetFault('INVALID_ENDPOINT');
  }
  assertPreset(!u.username && !u.password && !u.hash && (allowQuery || !u.search), 'INVALID_ENDPOINT');
  const local = localName(u.hostname);
  if (local) {
    const authority = raw.match(/^[a-z]+:\/\/([^/?#]+)/i)?.[1];
    assertPreset(
      authority && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?$/i.test(authority),
      'INVALID_ENDPOINT',
    );
  }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  assertPreset(u.protocol === 'https:' || (local && u.protocol === 'http:'), 'INSECURE_ENDPOINT');
  if (!local) {
    assertPreset(
      !u.hostname.endsWith('.') &&
        !/(^|\.)(?:localhost|local|internal|lan|home|test|invalid)$/.test(u.hostname),
      'PRIVATE_ENDPOINT',
    );
    assertPreset(isIP(host) ? publicAddress(host) : u.hostname.includes('.'), 'PRIVATE_ENDPOINT');
  }
  return u;
}
export function presetGatewayBase(
  e: PresetEndpoints,
  protocol: 'openai-chat' | 'openai-responses' | 'anthropic-messages' | 'gemini-native',
): string {
  const key = (
    {
      'openai-chat': 'chat',
      'openai-responses': 'responses',
      'anthropic-messages': 'anthropic',
      'gemini-native': 'gemini',
    } as const
  )[protocol];
  const raw = e[key];
  assertPreset(raw, 'PROTOCOL_NOT_CONFIGURED');
  const u = presetUrl(raw);
  let base = u.href.replace(/\/+$/, '');
  if (key === 'anthropic' && u.pathname !== '/' && !/\/v1$/.test(base)) base += '/v1';
  return base;
}
export interface PresetFetchInit {
  method?: string;
  headers?: RequestInit['headers'];
  body?: string;
  signal?: AbortSignal;
  proxyUrl?: string;
  allowPublicHttp?: boolean;
  allowRedirectResponse?: boolean;
  decompressManaged?: boolean;
}
type WriteGate = {
  authorize(): Promise<void>;
  commit(): void;
};
export function presetFetch(raw: string, init: PresetFetchInit = {}): Promise<Response> {
  return fetchRelay(raw, init, true);
}
export async function fetchRelay(
  raw: string,
  init: PresetFetchInit,
  managed: boolean,
  gate?: WriteGate,
): Promise<Response> {
  // Managed definitions must pin a public DNS result. Host-configured channels may use a trusted private endpoint.
  const u =
    managed && !init.allowPublicHttp ? presetUrl(raw, true) : new URL(raw),
    method = init.method ?? 'GET';
  if (managed && init.allowPublicHttp) {
    assertPreset(
      typeof raw === 'string' &&
        raw.length <= 2048 &&
        raw.trim() === raw &&
        !/[\\\u0000-\u0020\u007f]/.test(raw),
      'INVALID_ENDPOINT',
    );
    assertPreset(
      (u.protocol === 'http:' || u.protocol === 'https:') &&
        !u.username &&
        !u.password &&
        !isPrivateHostname(u.hostname),
      'PRIVATE_ENDPOINT',
    );
  }
  assertPreset(
    (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password,
    'INVALID_ENDPOINT',
  );
  assertPreset(['GET', 'HEAD', 'POST'].includes(method), 'UNSUPPORTED_METHOD');
  const headers = new Headers(init.headers);
  // Node may flush Expect headers when constructing ClientRequest, ahead of the socket gate.
  if (gate) assertPreset(!headers.has('expect'), 'UNSAFE_HEADER');
  for (const key of [
    'host',
    'proxy-authorization',
    'proxy-connection',
    'connection',
    'transfer-encoding',
    'content-length',
    'upgrade',
    'te',
    'trailer',
  ]) {
    if (managed) assertPreset(!headers.has(key), 'UNSAFE_HEADER');
  }
  if ((managed && !init.decompressManaged) || !headers.has('accept-encoding')) {
    headers.set('accept-encoding', 'identity');
  }
  headers.set('host', u.host);

  const signal = init.signal ?? AbortSignal.timeout(120000);
  signal.throwIfAborted();
  const proxy = resolveProxyUrl(u, init.proxyUrl, process.env);
  let tunnelSocket: Socket | TLSSocket | undefined;
  let address = u.hostname.replace(/^\[|\]$/g, '');
  if (proxy) {
    tunnelSocket = await openProxiedConnection(proxy, u, signal);
    if (signal.aborted) {
      tunnelSocket.destroy();
      throw new PresetFault('REQUEST_CANCELLED');
    }
  } else if (managed && u.hostname === 'localhost') {
    address = '127.0.0.1';
  } else if (managed && !isIP(address)) {
    const query = lookup(address, { all: true, verbatim: true });
    const results = await new Promise<Awaited<typeof query>>((resolve, reject) => {
      const stopped = () => reject(new PresetFault('REQUEST_CANCELLED'));
      signal.addEventListener('abort', stopped, { once: true });
      query
        .then(resolve, () => reject(new PresetFault('PROVIDER_UNREACHABLE')))
        .finally(() => signal.removeEventListener('abort', stopped));
      if (signal.aborted) stopped();
    });
    signal.throwIfAborted();
    address = verifiedAddress(results);
  }
  const secure = u.protocol === 'https:';
  let tunnelAgent: HttpAgent | HttpsAgent | undefined;
  let onPreAttachError: (() => void) | undefined;
  if (tunnelSocket) {
    onPreAttachError = () => {
      tunnelSocket?.destroy();
    };
    tunnelSocket.once('error', onPreAttachError);
    tunnelAgent = secure ? new HttpsAgent({ keepAlive: false }) : new HttpAgent({ keepAlive: false });
    tunnelAgent.createConnection = () => tunnelSocket!;
  }
  return new Promise((resolve, reject) => {
    const failAndCleanup = (err: unknown) => {
      if (tunnelSocket && onPreAttachError) tunnelSocket.off('error', onPreAttachError);
      tunnelSocket?.destroy();
      reject(err);
    };
    // Connect to the already validated address. Preserve the intended host for the HTTP Host field and TLS verification.
    const send = secure ? requestHttps : requestHttp;
    let sent = false;
    const req = send(
      {
        hostname: address,
        port: u.port || undefined,
        path: u.pathname + u.search,
        method,
        headers: Object.fromEntries(headers),
        agent: tunnelAgent ?? false,
        signal,
        ...(secure ? { rejectUnauthorized: true } : {}),
        ...(secure && !isIP(u.hostname.replace(/^\[|\]$/g, '')) ? { servername: u.hostname } : {}),
      },
      (response) => {
        if (!sent) {
          response.destroy();
          reject(new PresetFault('PROVIDER_UNREACHABLE'));
          return;
        }
        const status = response.statusCode ?? 0;
        if (status < 200 || status > 599) {
          response.destroy();
          reject(new PresetFault('INVALID_PROVIDER_STATUS'));
          return;
        }
        if (status >= 300 && status < 400 && !init.allowRedirectResponse) {
          response.destroy();
          reject(new PresetFault('REDIRECT_DENIED'));
          return;
        }
        const headerMap = new Headers();
        for (const [key, value] of Object.entries(response.headers)) {
          if (value === undefined) continue;
          for (const cell of Array.isArray(value) ? value : [value]) headerMap.append(key, cell);
        }
        const redirectEmpty = status >= 300 && status < 400;
        const empty = method === 'HEAD' || status === 204 || status === 205 || redirectEmpty;
        if (empty) response.resume();
        let source: Readable = response;
        if (!empty && (!managed || init.decompressManaged)) {
          const decoding = (headerMap.get('content-encoding') ?? '')
            .split(',')
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean)
            .reverse();
          if (decoding.length > 0) {
            const codecs = decoding.map((c) =>
              ['gzip', 'x-gzip'].includes(c)
                ? createGunzip
                : c === 'br'
                  ? createBrotliDecompress
                  : c === 'deflate'
                    ? createInflate
                    : undefined,
            );
            if (codecs.every((codec) => codec !== undefined)) {
              for (const codec of codecs) source = source.compose(codec());
              headerMap.delete('content-encoding');
              headerMap.delete('content-length');
            }
          }
        }
        resolve(
          new Response(empty ? null : (Readable.toWeb(source) as ReadableStream<Uint8Array>), {
            status,
            headers: headerMap,
          }),
        );
      },
    );
    req.once('error', () =>
      failAndCleanup(new PresetFault(signal.aborted ? 'REQUEST_CANCELLED' : 'PROVIDER_UNREACHABLE')),
    );
    // A new Agent-less request does not write HTTP until end(). HTTPS must also pass peer verification.
    // Note: pre-connected tunnel sockets via createConnection may bind to req.socket synchronously inside send().
    const attachSocket = (socket: Socket | TLSSocket) => {
      if (tunnelSocket && onPreAttachError && socket === tunnelSocket) {
        tunnelSocket.off('error', onPreAttachError);
      }
      const write = async () => {
        try {
          signal.throwIfAborted();
          if (gate) await gate.authorize();
          signal.throwIfAborted();
          if (req.destroyed || socket.destroyed || !socket.writable)
            throw new PresetFault('PROVIDER_UNREACHABLE');
          gate?.commit();
          sent = true;
          if (tunnelSocket && socket.isPaused()) socket.resume();
          req.end(init.body);
        } catch (error) {
          failAndCleanup(error);
          req.destroy();
        }
      };
      if (secure && !(socket as TLSSocket).authorized) socket.once('secureConnect', write);
      else if (!secure && socket.connecting) socket.once('connect', write);
      else void write();
    };
    if (req.socket) attachSocket(req.socket);
    else req.once('socket', attachSocket);
  });
}
export async function boundedJson(response: Response, limit: number): Promise<unknown> {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new PresetFault('PROVIDER_REQUEST_FAILED');
  }
  const reader = response.body.getReader(),
    chunks: Buffer[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      assertPreset(length <= limit, 'CATALOG_TOO_LARGE');
      chunks.push(Buffer.from(value));
    }
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    } catch {
      throw new PresetFault('INVALID_PROVIDER_JSON');
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
