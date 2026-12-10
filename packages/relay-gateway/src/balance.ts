import type { RelayChannelConfig } from '@hlhaya-porta/contracts';
import type { CredentialResolver } from './index.js';
import { RelayFault } from './config.js';
import { fetchRelay } from './preset-network.js';
export function balanceUrl(channel: RelayChannelConfig) {
  if (!channel.balanceEndpoint || !channel.enabled) return;
  const base = new URL(channel.baseUrl);
  if (!URL.canParse(channel.balanceEndpoint, base.href)) return;
  const url = new URL(channel.balanceEndpoint, base);
  if (url.origin !== base.origin || url.username || url.password || url.search || url.hash) return;
  return url;
}
export async function readBalance(channel: RelayChannelConfig | undefined, resolve: CredentialResolver) {
  const url = channel && balanceUrl(channel);
  if (!channel || !url) throw new RelayFault('BALANCE_UNAVAILABLE');
  const key = await resolve(channel.credentialRef);
  if (!key) throw new RelayFault('BALANCE_CREDENTIAL_REQUIRED');
  const headers = new Headers({ accept: 'application/json' });
  if (channel.protocol === 'anthropic-messages') headers.set('x-api-key', key);
  else if (channel.protocol === 'gemini-native') headers.set('x-goog-api-key', key);
  else headers.set('authorization', 'Bearer ' + key);
  const response = await fetchRelay(
    url.href,
    {
      method: 'GET',
      headers,
      proxyUrl: channel.proxyUrl,
      signal: AbortSignal.timeout(4000),
    },
    Boolean(channel.managed),
  );
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new RelayFault('BALANCE_FAILED');
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      total += r.value.length;
      if (total > 16384) throw new RelayFault('BALANCE_RESPONSE_LIMIT');
      chunks.push(r.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (
    typeof body?.amount !== 'number' ||
    !Number.isFinite(body.amount) ||
    typeof body.currency !== 'string' ||
    !/^[A-Z]{3,8}$/.test(body.currency)
  )
    throw new RelayFault('BALANCE_RESPONSE_INVALID');
  return { amount: body.amount, currency: body.currency };
}
