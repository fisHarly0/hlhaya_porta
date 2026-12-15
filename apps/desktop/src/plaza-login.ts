import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

export const issuer = 'https://api.hlhaya.cn';
export const client = 'porta-desktop';
export const scope = 'profile:read models:read balance:read chat:invoke';
const nonce = () => randomBytes(32).toString('base64url');
export type OpenBrowser = (url: string) => Promise<void>;

// No redirect destination, code or verifier goes through Electron IPC.
export function authorize(open: OpenBrowser, signal: AbortSignal) {
  return new Promise<{code:string; redirect_uri:string; code_verifier:string}>((resolve, reject) => {
    if (signal.aborted) return reject(new Error());
    const state = nonce(), verifier = nonce();
    let done = false;
    const server = createServer({maxHeaderSize:8192, requestTimeout:10000, headersTimeout:5000});
    const fail = () => finish();
    function finish(code?:string, redirect?:string) {
      if (done) return;
      done = true;
      signal.removeEventListener('abort', fail);
      server.close();
      server.closeAllConnections();
      if (code && redirect) resolve({code, redirect_uri:redirect, code_verifier:verifier});
      else reject(new Error());
    }
    signal.addEventListener('abort', fail, {once:true});
    server.on('error', fail);
    server.listen({host:'127.0.0.1', port:0, exclusive:true, signal}, () => {
      const address = server.address();
      if (done || !address || typeof address === 'string') return fail();
      const host = '127.0.0.1:' + address.port;
      const redirect = 'http://' + host + '/porta/callback';
      server.on('request', (req,res) => {
        res.setHeader('Cache-Control','no-store');
        res.setHeader('Referrer-Policy','no-referrer');
        res.setHeader('Content-Type','text/plain; charset=utf-8');
        const url = req.url ?? '';
        const q = new URLSearchParams(url.slice(url.indexOf('?')+1));
        const one = (k:string) => q.getAll(k).length === 1 ? q.get(k) : null;
        if (done || req.method !== 'GET' || req.headers.host !== host ||
            !url.startsWith('/porta/callback?') || one('state') !== state || one('iss') !== issuer) {
          res.writeHead(400).end('无效回调'); return;
        }
        const value = one('code');
        const code = value && /^[A-Za-z0-9._~-]{16,512}$/.test(value) && !q.has('error') ? value : undefined;
        res.end(code ? '请返回 Porta 继续。' : '授权未完成。', () => finish(code, redirect));
      });
      const auth = new URL('/oauth/authorize', issuer);
      auth.search = new URLSearchParams({client_id:client, redirect_uri:redirect, response_type:'code',
        scope, state, code_challenge_method:'S256',
        code_challenge:createHash('sha256').update(verifier).digest('base64url')}).toString();
      void Promise.resolve().then(() => { if (!done) return open(auth.href); }).catch(fail);
    });
  });
}
