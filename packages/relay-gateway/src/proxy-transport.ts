import { isIP, Socket } from 'node:net';
import tls from 'node:tls';
import { PresetFault } from './preset-types.js';

const PROXY_PROTOCOLS = new Set(['http:', 'https:', 'socks5:', 'socks5h:']);

export function maskProxyUrl(raw?: string): string | undefined {
  if (!raw?.trim()) return undefined;
  try {
    const u = new URL(raw);
    if (!PROXY_PROTOCOLS.has(u.protocol) || !u.hostname) return undefined;
    return `${u.protocol}//${u.host}`;
  } catch {
    return undefined;
  }
}

function isLoopbackHost(hostname: string): boolean {
  const bare = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return bare === 'localhost' || bare === '::1' || (isIP(bare) === 4 && bare.startsWith('127.'));
}

function matchesNoProxy(targetUrl: URL, noProxyRaw?: string): boolean {
  if (!noProxyRaw?.trim()) return false;
  const host = targetUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const port = targetUrl.port || (targetUrl.protocol === 'https:' ? '443' : '80');
  const entries = noProxyRaw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  for (const entry of entries) {
    if (entry === '*') return true;
    const colonIdx = entry.lastIndexOf(':');
    let patternHost = entry;
    let patternPort: string | undefined;
    if (
      colonIdx > 0 &&
      !isIP(entry) &&
      !entry.endsWith(']') &&
      /^\d+$/.test(entry.slice(colonIdx + 1))
    ) {
      patternHost = entry.slice(0, colonIdx);
      patternPort = entry.slice(colonIdx + 1);
    }
    patternHost = patternHost.replace(/^\[|\]$/g, '');
    if (patternPort && patternPort !== port) continue;
    const barePattern = patternHost.replace(/^\.+/, '');
    if (!barePattern) continue;
    if (host === barePattern || host.endsWith('.' + barePattern)) {
      return true;
    }
  }
  return false;
}

function parseProxyUrl(raw: string, strictExplicit: boolean): URL | undefined {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || /[\u0000-\u0020\u007f]/.test(trimmed)) {
    if (strictExplicit) throw new PresetFault('INVALID_PROXY');
    return undefined;
  }
  try {
    const u = new URL(trimmed);
    if (!PROXY_PROTOCOLS.has(u.protocol) || !u.hostname || u.search || u.hash) {
      if (strictExplicit) throw new PresetFault('INVALID_PROXY');
      return undefined;
    }
    return u;
  } catch {
    if (strictExplicit) throw new PresetFault('INVALID_PROXY');
    return undefined;
  }
}

export function resolveProxyUrl(
  targetUrl: URL,
  channelProxyUrl?: string,
  env: NodeJS.ProcessEnv = process.env,
): URL | undefined {
  if (isLoopbackHost(targetUrl.hostname)) return undefined;
  const noProxy = env.NO_PROXY ?? env.no_proxy;
  if (matchesNoProxy(targetUrl, noProxy)) return undefined;

  if (channelProxyUrl?.trim()) {
    return parseProxyUrl(channelProxyUrl, true);
  }
  const portaProxy = env.HLHAYA_PORTA_PROXY ?? env.hlhaya_porta_proxy;
  if (portaProxy?.trim()) {
    return parseProxyUrl(portaProxy, false);
  }
  const envProxy =
    targetUrl.protocol === 'https:'
      ? env.HTTPS_PROXY ?? env.https_proxy ?? env.ALL_PROXY ?? env.all_proxy
      : env.HTTP_PROXY ?? env.http_proxy ?? env.ALL_PROXY ?? env.all_proxy;
  if (envProxy?.trim()) {
    return parseProxyUrl(envProxy, false);
  }
  return undefined;
}

function connectRawToProxy(proxyUrl: URL, signal?: AbortSignal): Promise<Socket> {
  const host = proxyUrl.hostname.replace(/^\[|\]$/g, '');
  const defaultPort = proxyUrl.protocol === 'https:' ? 443 : proxyUrl.protocol === 'http:' ? 8080 : 1080;
  const port = Number(proxyUrl.port) || defaultPort;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new PresetFault('REQUEST_CANCELLED'));
      return;
    }
    const socket: Socket =
      proxyUrl.protocol === 'https:'
        ? tls.connect({
            host,
            port,
            servername: isIP(host) ? undefined : host,
            rejectUnauthorized: true,
          })
        : new Socket();
    let settled = false;
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      socket.off('error', onError);
      socket.off('end', onError);
      socket.off('close', onError);
      socket.off(proxyUrl.protocol === 'https:' ? 'secureConnect' : 'connect', onReady);
    };
    const onReady = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(socket);
    };
    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      socket.destroy();
      reject(new PresetFault(signal?.aborted ? 'REQUEST_CANCELLED' : 'PROXY_CONNECT_FAILED'));
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      socket.destroy();
      reject(new PresetFault('REQUEST_CANCELLED'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    socket.once('error', onError);
    socket.once('end', onError);
    socket.once('close', onError);
    if (proxyUrl.protocol === 'https:') {
      socket.once('secureConnect', onReady);
    } else {
      socket.once('connect', onReady);
      socket.connect(port, host);
    }
  });
}

function readUntil(
  socket: Socket,
  predicate: (buf: Buffer) => { done: boolean; consumed?: number },
  signal?: AbortSignal,
): Promise<{ data: Buffer; rest: Buffer }> {
  return new Promise((resolve, reject) => {
    let chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('end', onError);
      socket.off('close', onError);
    };
    const fail = (code: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      socket.destroy();
      reject(new PresetFault(code));
    };
    const onAbort = () => fail('REQUEST_CANCELLED');
    const onError = () => fail(signal?.aborted ? 'REQUEST_CANCELLED' : 'PROXY_CONNECT_FAILED');
    const onData = (chunk: Buffer) => {
      if (settled) return;
      chunks.push(chunk);
      total += chunk.byteLength;
      if (total > 16384) {
        fail('PROXY_CONNECT_FAILED');
        return;
      }
      const merged = Buffer.concat(chunks, total);
      chunks = [merged];
      const check = predicate(merged);
      if (check.done) {
        settled = true;
        socket.pause();
        cleanup();
        const cut = check.consumed ?? merged.length;
        resolve({ data: merged.subarray(0, cut), rest: merged.subarray(cut) });
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    socket.on('data', onData);
    socket.once('error', onError);
    socket.once('end', onError);
    socket.once('close', onError);
    if (socket.isPaused()) socket.resume();
  });
}

function decodeProxyCreds(proxyUrl: URL): { user: string; pass: string } | undefined {
  if (!proxyUrl.username && !proxyUrl.password) return undefined;
  try {
    return {
      user: decodeURIComponent(proxyUrl.username),
      pass: decodeURIComponent(proxyUrl.password),
    };
  } catch {
    throw new PresetFault('INVALID_PROXY');
  }
}

export async function connectViaHttpProxy(
  proxyUrl: URL,
  targetHost: string,
  targetPort: number,
  signal?: AbortSignal,
): Promise<Socket> {
  const creds = decodeProxyCreds(proxyUrl);
  const socket = await connectRawToProxy(proxyUrl, signal);
  const safeHost = targetHost.includes(':') && !targetHost.startsWith('[') ? `[${targetHost}]` : targetHost;
  const authority = `${safeHost}:${targetPort}`;
  const lines = [`CONNECT ${authority} HTTP/1.1`, `Host: ${authority}`];
  if (creds) {
    const token = Buffer.from(`${creds.user}:${creds.pass}`, 'utf8').toString('base64');
    lines.push(`Proxy-Authorization: Basic ${token}`);
  }
  lines.push('', '');
  socket.write(lines.join('\r\n'));

  const { data, rest } = await readUntil(
    socket,
    (buf) => {
      const idx = buf.indexOf('\r\n\r\n');
      return idx >= 0 ? { done: true, consumed: idx + 4 } : { done: false };
    },
    signal,
  );
  const statusLine = data.toString('latin1').split('\r\n', 1)[0] ?? '';
  if (/^HTTP\/1\.[01]\s+407(?:\s|$)/.test(statusLine)) {
    socket.destroy();
    throw new PresetFault('PROXY_AUTH_FAILED');
  }
  if (!/^HTTP\/1\.[01]\s+200(?:\s|$)/.test(statusLine)) {
    socket.destroy();
    throw new PresetFault('PROXY_CONNECT_FAILED');
  }
  if (rest.length > 0) socket.unshift(rest);
  return socket;
}

export async function connectViaSocks5Proxy(
  proxyUrl: URL,
  targetHost: string,
  targetPort: number,
  signal?: AbortSignal,
): Promise<Socket> {
  const creds = decodeProxyCreds(proxyUrl);
  const cleanTarget = targetHost.replace(/^\[|\]$/g, '');
  const ipVer = isIP(cleanTarget);
  const uBuf = creds ? Buffer.from(creds.user, 'utf8') : Buffer.alloc(0);
  const pBuf = creds ? Buffer.from(creds.pass, 'utf8') : Buffer.alloc(0);
  if (creds && (uBuf.length > 255 || pBuf.length > 255)) {
    throw new PresetFault('INVALID_PROXY');
  }
  const hostBuf = Buffer.from(cleanTarget, 'utf8');
  if (!ipVer && (hostBuf.length === 0 || hostBuf.length > 255)) {
    throw new PresetFault('INVALID_ENDPOINT');
  }

  const socket = await connectRawToProxy(proxyUrl, signal);
  const methods = creds ? [0x00, 0x02] : [0x00];
  socket.write(Buffer.from([0x05, methods.length, ...methods]));

  const greet = await readUntil(socket, (buf) => (buf.length >= 2 ? { done: true, consumed: 2 } : { done: false }), signal);
  if (greet.rest.length > 0) socket.unshift(greet.rest);
  if (greet.data[0] !== 0x05 || (greet.data[1] !== 0x00 && (!creds || greet.data[1] !== 0x02))) {
    socket.destroy();
    throw new PresetFault('PROXY_CONNECT_FAILED');
  }

  if (greet.data[1] === 0x02) {
    socket.write(Buffer.concat([Buffer.from([0x01, uBuf.length]), uBuf, Buffer.from([pBuf.length]), pBuf]));
    const authResp = await readUntil(
      socket,
      (buf) => (buf.length >= 2 ? { done: true, consumed: 2 } : { done: false }),
      signal,
    );
    if (authResp.rest.length > 0) socket.unshift(authResp.rest);
    if (authResp.data[0] !== 0x01 || authResp.data[1] !== 0x00) {
      socket.destroy();
      throw new PresetFault('PROXY_AUTH_FAILED');
    }
  }

  const portBuf = Buffer.allocUnsafe(2);
  portBuf.writeUInt16BE(targetPort, 0);
  let addrHeader: Buffer;
  if (ipVer === 4) {
    addrHeader = Buffer.from([0x05, 0x01, 0x00, 0x01, ...cleanTarget.split('.').map(Number)]);
  } else if (ipVer === 6) {
    addrHeader = Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x04]), parseIpv6To16Bytes(cleanTarget)]);
  } else {
    addrHeader = Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]), hostBuf]);
  }
  socket.write(Buffer.concat([addrHeader, portBuf]));

  const reply = await readUntil(
    socket,
    (buf) => {
      if (buf.length < 4) return { done: false };
      const atyp = buf[3];
      let needed = -1;
      if (atyp === 0x01) needed = 4 + 4 + 2;
      else if (atyp === 0x04) needed = 4 + 16 + 2;
      else if (atyp === 0x03) needed = buf.length >= 5 ? 4 + 1 + buf[4]! + 2 : -1;
      else return { done: true, consumed: 4 };
      return needed > 0 && buf.length >= needed ? { done: true, consumed: needed } : { done: false };
    },
    signal,
  );
  if (reply.data[0] !== 0x05 || reply.data[1] !== 0x00 || ![0x01, 0x03, 0x04].includes(reply.data[3]!)) {
    socket.destroy();
    throw new PresetFault('PROXY_CONNECT_FAILED');
  }
  if (reply.rest.length > 0) socket.unshift(reply.rest);
  return socket;
}

export async function openProxyTunnelSocket(
  proxyUrl: URL,
  targetUrl: URL,
  signal?: AbortSignal,
): Promise<Socket> {
  const targetHost = targetUrl.hostname.replace(/^\[|\]$/g, '');
  const targetPort = Number(targetUrl.port) || (targetUrl.protocol === 'https:' ? 443 : 80);
  if (proxyUrl.protocol === 'socks5:' || proxyUrl.protocol === 'socks5h:') {
    return connectViaSocks5Proxy(proxyUrl, targetHost, targetPort, signal);
  }
  return connectViaHttpProxy(proxyUrl, targetHost, targetPort, signal);
}

function parseIpv6To16Bytes(rawIp: string): Buffer {
  const withoutZone = rawIp.split('%', 1)[0]!;
  const [headPart, tailPart] = withoutZone.split('::');
  const expandSide = (part: string): number[] => {
    if (!part) return [];
    const tokens = part.split(':');
    const out: number[] = [];
    for (const tok of tokens) {
      if (tok.includes('.')) {
        const octets = tok.split('.').map(Number);
        out.push(((octets[0]! << 8) | octets[1]!) & 0xffff, ((octets[2]! << 8) | octets[3]!) & 0xffff);
      } else {
        out.push(Number.parseInt(tok || '0', 16) & 0xffff);
      }
    }
    return out;
  };
  const left = expandSide(headPart ?? '');
  const right = tailPart !== undefined ? expandSide(tailPart) : [];
  const zeros = tailPart !== undefined ? Math.max(0, 8 - left.length - right.length) : 0;
  const groups = [...left, ...Array<number>(zeros).fill(0), ...right].slice(0, 8);
  const buf = Buffer.alloc(16);
  for (let i = 0; i < groups.length; i++) {
    buf.writeUInt16BE(groups[i]!, i * 2);
  }
  return buf;
}

export async function openProxiedConnection(
  proxyUrl: URL,
  targetUrl: URL,
  signal?: AbortSignal,
): Promise<Socket | tls.TLSSocket> {
  const socket = await openProxyTunnelSocket(proxyUrl, targetUrl, signal);
  // 保持 http: 隧道暂停态（防丢弃 socket.unshift(rest) 预读字节），待 preset-network attachSocket 挂载后再 resume；https: 先挂载 tls.connect 再 resume
  if (targetUrl.protocol !== 'https:') return socket;
  if (signal?.aborted) {
    socket.destroy();
    throw new PresetFault('REQUEST_CANCELLED');
  }
  const host = targetUrl.hostname.replace(/^\[|\]$/g, '');
  return new Promise((resolve, reject) => {
    const tlsSock = tls.connect({
      socket,
      servername: isIP(host) ? undefined : host,
      rejectUnauthorized: true,
    });
    if (socket.isPaused()) socket.resume();
    let settled = false;
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      tlsSock.off('error', onFail);
      tlsSock.off('end', onFail);
      tlsSock.off('close', onFail);
      tlsSock.off('secureConnect', onSecureConnect);
    };
    const onFail = () => {
      if (settled) return;
      settled = true;
      cleanup();
      tlsSock.destroy();
      reject(new PresetFault(signal?.aborted ? 'REQUEST_CANCELLED' : 'PROXY_CONNECT_FAILED'));
    };
    const onAbort = () => onFail();
    const onSecureConnect = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(tlsSock);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    tlsSock.once('error', onFail);
    tlsSock.once('end', onFail);
    tlsSock.once('close', onFail);
    tlsSock.once('secureConnect', onSecureConnect);
  });
}
