import type { RelayChannelConfig } from '@hlhaya-porta/contracts';
import type { CredentialResolver } from './credential.js';
import { RelayFault } from './config.js';
import { boundedJson, fetchRelay } from './preset-network.js';

const EMBEDDING_RESPONSE_LIMIT = 16 * 1024 * 1024;

function buildEmbeddingsUrl(baseUrl: string): URL {
  const clean = baseUrl.replace(/\/+$/, '');
  const endpoint = clean.endsWith('/v1') ? clean + '/embeddings' : clean + '/v1/embeddings';
  return new URL(endpoint);
}

export async function createEmbeddings(
  channel: RelayChannelConfig | undefined,
  model: string,
  inputs: string[],
  resolve: CredentialResolver,
  signal?: AbortSignal,
): Promise<Float32Array[]> {
  if (!channel || !channel.enabled) throw new RelayFault('EMBEDDING_CHANNEL_UNAVAILABLE');
  if (inputs.length === 0) return [];
  const key = channel.noKey ? undefined : await resolve(channel.credentialRef);
  if (!channel.noKey && !key) throw new RelayFault('EMBEDDING_CREDENTIAL_REQUIRED');

  const headers = new Headers({
    'content-type': 'application/json',
    accept: 'application/json',
  });
  if (key) {
    if (channel.protocol === 'anthropic-messages') headers.set('x-api-key', key);
    else if (channel.protocol === 'gemini-native') headers.set('x-goog-api-key', key);
    else headers.set('authorization', 'Bearer ' + key);
  }

  const upstreamModel = channel.modelMapping?.[model] ?? model;
  const timeout = AbortSignal.timeout(20_000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const res = await fetchRelay(
    buildEmbeddingsUrl(channel.baseUrl).href,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: upstreamModel, input: inputs }),
      proxyUrl: channel.proxyUrl,
      signal: combined,
    },
    Boolean(channel.managed),
  );
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    throw new RelayFault('EMBEDDING_UPSTREAM_FAILED');
  }

  let raw: { data?: Array<{ index?: number; embedding?: unknown }>; embeddings?: unknown[] };
  try {
    raw = (await boundedJson(res, EMBEDDING_RESPONSE_LIMIT)) as typeof raw;
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message === 'CATALOG_TOO_LARGE' || (err as { code?: string }).code === 'CATALOG_TOO_LARGE')
    ) {
      throw new RelayFault('EMBEDDING_RESPONSE_LIMIT');
    }
    throw err;
  }
  let vectors: unknown[] | undefined;
  if (Array.isArray(raw.data)) {
    const sorted = [...raw.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    vectors = sorted.map((item) => item.embedding);
  } else if (Array.isArray(raw.embeddings)) {
    vectors = raw.embeddings;
  }
  if (!vectors || vectors.length !== inputs.length) {
    throw new RelayFault('EMBEDDING_COUNT_MISMATCH');
  }

  return vectors.map((vec) => {
    if (
      !Array.isArray(vec) ||
      vec.length < 2 ||
      vec.length > 8192 ||
      vec.some((v) => typeof v !== 'number' || !Number.isFinite(v))
    ) {
      throw new RelayFault('EMBEDDING_INVALID_VECTOR');
    }
    return Float32Array.from(vec as number[]);
  });
}
