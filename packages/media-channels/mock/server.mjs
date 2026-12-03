import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { imageBytes, videoBytes } from './media-bytes.mjs';
const hash = (b) => createHash('sha256').update(b).digest('hex');

export async function startMediaMock(channelIds = ['A', 'B', 'C']) {
  const submissions = [],
    queries = [],
    jobs = new Map(),
    rejections = new Map(),
    byRemote = new Map(),
    drop = new Set(),
    deny = new Map();
  const send = (res, code, payload) =>
    res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(payload));
  const servers = new Map();
  async function close() {
    await Promise.all(
      [...servers.values()].map((server) => {
        server.closeAllConnections();
        return new Promise((done) => server.close(done));
      }),
    );
    servers.clear();
  }
  try {
    for (const owner of channelIds) {
      const server = createServer(async (req, res) => {
        try {
          const parts = new URL(req.url, 'http://127.0.0.1').pathname
            .slice(1)
            .split('/')
            .map(decodeURIComponent);
          const [channelId, route, id, key] = parts;
          if (req.headers.origin || req.headers['sec-fetch-site'] === 'cross-site') return send(res, 403, {});
          if (route !== 'jobs' || channelId !== owner) return send(res, 404, {});
          if (req.method === 'GET') {
            const k = id === 'by-key' ? key : byRemote.get(channelId + '/' + id);
            if (queries.length >= 256) queries.shift();
            queries.push({ channelId, idempotencyKey: k, remoteTaskId: id === 'by-key' ? undefined : id });
            const job = jobs.get(channelId + '/' + k);
            return job
              ? send(res, 200, job.receipt)
              : send(res, 404, rejections.get(channelId + '/' + k) ?? {});
          }
          if (req.method !== 'POST' || parts.length !== 2) return send(res, 405, {});
          if ((req.headers['content-type'] ?? '').split(';')[0] !== 'application/json')
            return send(res, 415, {});
          const chunks = [];
          let n = 0;
          for await (const part of req) {
            n += part.length;
            if (n > 6 * 1024 * 1024) return send(res, 413, {});
            chunks.push(part);
          }
          const body = Buffer.concat(chunks),
            r = JSON.parse(body);
          const inputHashes = r.references.map(({ bytesBase64, sha256, ...entry }) => {
            const bytes = Buffer.from(bytesBase64, 'base64');
            return { ...entry, sha256: hash(bytes), matches: sha256 === hash(bytes) };
          });
          if (submissions.length >= 256) submissions.shift();
          submissions.push({
            channelId,
            idempotencyKey: r.idempotencyKey,
            model: r.model,
            kind: r.kind,
            params: r.params,
            references: inputHashes,
          });
          const jobKey = channelId + '/' + r.idempotencyKey,
            old = jobs.get(jobKey);
          if (old) return old.inputHash === hash(body) ? send(res, 200, old.receipt) : send(res, 409, {});
          // 保留已签发回执直到退出。达到模拟单容量后明确拒单，避免服务长期运行时丢失旧单。
          if (jobs.size >= 256)
            return send(res, 429, {
              channelId,
              idempotencyKey: r.idempotencyKey,
              status: 'not_accepted',
              assets: [],
            });
          const refusal = deny.get(channelId);
          if (refusal) {
            deny.delete(channelId);
            const receipt = {
              channelId,
              idempotencyKey: r.idempotencyKey,
              status: 'not_accepted',
              assets: [],
            };
            rejections.set(jobKey, receipt);
            return send(res, refusal, receipt);
          }
          if (
            r.channelId !== channelId ||
            inputHashes.some((i) => !i.matches) ||
            !['image', 'video'].includes(r.kind)
          )
            return send(res, 400, {});
          const color = Buffer.from(hash(body), 'hex'),
            p = r.params;
          if (
            (r.kind === 'image' &&
              ![p.width, p.height].every((n) => Number.isInteger(n) && n >= 1 && n <= 4096)) ||
            (r.kind === 'video' &&
              !(Number.isInteger(p.durationSec) && p.durationSec >= 1 && p.durationSec <= 60))
          )
            return send(res, 400, {});
          const bytes =
            r.kind === 'image' ? imageBytes(p.width, p.height, color) : videoBytes(p.durationSec, color);
          const asset = {
            kind: r.kind,
            bytesBase64: bytes.toString('base64'),
            sha256: hash(bytes),
            ...(r.kind === 'image'
              ? { mimeType: 'image/png', width: p.width, height: p.height }
              : { mimeType: 'video/x-msvideo', width: 2, height: 2, durationSec: p.durationSec }),
          };
          const remoteTaskId = randomUUID();
          const receipt = {
            channelId,
            idempotencyKey: r.idempotencyKey,
            status: 'completed',
            remoteTaskId,
            reportedModel: r.model,
            assets: [asset],
          };
          byRemote.set(channelId + '/' + remoteTaskId, r.idempotencyKey);
          jobs.set(jobKey, { inputHash: hash(body), receipt });
          if (drop.delete(channelId)) {
            res.destroy();
            return;
          }
          return send(res, 200, receipt);
        } catch {
          if (!res.destroyed) send(res, 400, {});
        }
      });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      servers.set(owner, server);
    }
  } catch (e) {
    await close();
    throw e;
  }
  return {
    endpoint: (channelId) =>
      'http://127.0.0.1:' + servers.get(channelId).address().port + '/' + encodeURIComponent(channelId),
    submissions,
    queries,
    dropNextReceipt: (channelId) => drop.add(channelId),
    denyNext: (channelId, code) => deny.set(channelId, code),
    close,
  };
}
