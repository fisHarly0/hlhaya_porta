import { z } from 'zod';
import { FORBIDDEN_EXTRA_HEADER_NAMES } from '@hlhaya-porta/contracts';
import type { RelayChannelConfig, RelayRoutingPolicy } from '@hlhaya-porta/contracts';

const positive = z.number().int().positive().max(2_147_483_647);
export const channelSchema = z
  .object({
    id: z.string().min(1),
    name: z.string(),
    protocol: z.enum(['openai-chat', 'openai-responses', 'anthropic-messages', 'gemini-native']),
    baseUrl: z.url().refine((s) => {
      const u = new URL(s);
      return (
        !u.username &&
        !u.password &&
        !u.search &&
        !u.hash &&
        (u.protocol === 'https:' ||
          (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)))
      );
    }),
    proxyUrl: z
      .url()
      .max(2048)
      .refine((s) => {
        const u = new URL(s);
        return (
          ['http:', 'https:', 'socks5:', 'socks5h:'].includes(u.protocol) &&
          Boolean(u.hostname) &&
          !u.search &&
          !u.hash
        );
      })
      .optional(),
    optionalLocalKey:z.boolean().optional(),managed:z.boolean().optional(),noKey:z.boolean().optional(),localMagpie:z.boolean().optional(),
    credentialRef: z.string().min(1),
    balanceEndpoint: z.string().min(1).max(2048).optional(),
    enabled: z.boolean(),
    priority: z.number().int(),
    modelMapping: z.record(z.string(), z.string()),
    supportedModels: z.array(z.string()),
    extraHeaders: z
      .record(z.string(), z.string())
      .refine((h) =>
        Object.keys(h).every(
          (k) =>
            !new Set<string>([
              ...FORBIDDEN_EXTRA_HEADER_NAMES,
              'host',
              'cookie',
              'content-length',
              'transfer-encoding',
            ]).has(k.trim().toLowerCase()),
        ),
      ),
    timeouts: z.object({ ttftTimeoutMs: positive, idleChunkTimeoutMs: positive, totalTimeoutMs: positive }),
    parseInlineThinkTag: z.boolean(),
    sanitizeToolSchema: z.enum(['none', 'openai-compat', 'strict-gemini']),
  })
  .partial({
    modelMapping: true,
    supportedModels: true,
    extraHeaders: true,
    timeouts: true,
    parseInlineThinkTag: true,
    sanitizeToolSchema: true,
  }).refine(c=>!(c.noKey||c.localMagpie||c.optionalLocalKey) || ['localhost','127.0.0.1','[::1]'].includes(new URL(c.baseUrl).hostname));

export const policySchema = z.object({
  mode: z.enum(['failover', 'aggregation']),
  primaryChannelId: z.string().optional(),
  failoverQueue: z.array(z.string()),
  retryOnStatusCodes: z.array(z.number().int().min(400).max(599)),
  maxAttempts: positive,
  circuitBreaker: z.object({ failureThreshold: positive, cooldownMs: positive, halfOpenMaxCalls: positive }),
});

export function candidates(
  channels: RelayChannelConfig[],
  policy: RelayRoutingPolicy,
  model: string,
  preferred?: string,
) {
  const enabled = channels.filter((c) => c.enabled);
  const ordered =
    policy.mode === 'aggregation'
      ? enabled
          .filter((c) => c.supportedModels?.includes(model) || Object.hasOwn(c.modelMapping ?? {}, model))
          .sort((a, b) => a.priority - b.priority)
          .map((c) => c.id)
      : policy.primaryChannelId || policy.failoverQueue.length
        ? [policy.primaryChannelId, ...policy.failoverQueue]
        : enabled.filter(c => c.managed && (c.supportedModels?.includes(model) || Object.hasOwn(c.modelMapping ?? {}, model)))
            .sort((a,b) => a.priority-b.priority).map(c => c.id);
  return [...new Set([preferred, ...ordered])].flatMap((id) => enabled.find((c) => c.id === id) ?? []);
}

export class RelayFault extends Error {
  constructor(
    readonly code: string,
    readonly httpStatus?: number,
  ) {
    super(code);
  }
}
export type Wire = Record<string, unknown>;
export const object = z.record(z.string(), z.unknown());
export function record(v: unknown): Wire {
  return object.safeParse(v).data ?? {};
}
export function list(v: unknown): Wire[] {
  return Array.isArray(v) ? v.map(record) : [];
}
export function str(v: unknown) {
  return typeof v === 'string' ? v : '';
}
export function num(v: unknown) {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}
