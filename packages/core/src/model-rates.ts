import type { ModelRate, RelayAttemptTelemetry } from '@hlhaya-porta/contracts';
import { z } from 'zod';

export const rateSource = 'cc-switch@03e93b7（2026-11-21）· 标准文本参考价 / USD 每百万 token';
const base = (
  model: string,
  input: number,
  output: number,
  cacheRead: number,
  cacheWrite?: number,
): ModelRate => ({ model, input, output, cacheRead, ...(cacheWrite === undefined ? {} : { cacheWrite }) });
export const builtInRates = [
  base('gpt-5.4', 2.5, 15, 0.25),
  base('gpt-5.4-mini', 0.75, 4.5, 0.075),
  base('gpt-4.1', 2, 8, 0.5),
  base('gpt-4.1-mini', 0.4, 1.6, 0.1),
  base('gpt-4o', 2.5, 10, 1.25),
  base('gpt-4o-mini', 0.15, 0.6, 0.075),
  base('claude-sonnet-4-5-20250929', 3, 15, 0.3, 3.75),
  base('claude-haiku-4-5-20251001', 1, 5, 0.1, 1.25),
  base('gemini-2.5-flash', 0.3, 2.5, 0.03),
  base('gemini-2.5-flash-lite', 0.1, 0.4, 0.01),
];
const money = z
  .number()
  .min(0)
  .max(1e6)
  .refine((n) => n === Number(n.toFixed(6)));
const target = z.string().regex(/^[a-zA-Z0-9_-][\w.-]{0,99}$/);
const scope = z.enum(['global', 'channel', 'group']);
const scopedId = z.union([z.literal('*'), target]);
const model = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_./:@+~-]{0,199}$/);
const rule = z.strictObject({ scope, id: scopedId, limitUsd: money.refine((n) => n > 0) });
const rate = z.strictObject({
  channelId: target,
  model,
  input: money,
  output: money,
  cacheRead: money,
  cacheWrite: money.optional(),
});
export const budgetMutationInput = z
  .discriminatedUnion('action', [
    z.strictObject({ action: z.literal('rate'), rate }),
    z.strictObject({ action: z.literal('limit'), rule }),
    z.strictObject({
      action: z.literal('allow-once'),
      scope,
      id: scopedId,
      day: z.iso.date(),
      operationId: z.uuid(),
    }),
    z.strictObject({ action: z.literal('remove-limit'), scope, id: scopedId }),
  ])
  .refine((input) => {
    if (input.action === 'rate') return true;
    const t = input.action === 'limit' ? input.rule : input;
    return (t.scope === 'global') === (t.id === '*');
  });

export const priceUnits = (usd: number) => BigInt(Math.round(usd * 1e6));
export const limitUnits = (usd: number) => priceUnits(usd) * 1_000_000n;
export type Charge =
  | { kind: 'priced'; pico: bigint }
  | { kind: 'unknown' | 'unpriced' | 'partial'; pico?: undefined };
export function estimate(a: RelayAttemptTelemetry, rate?: ModelRate): Charge {
  const u = a.usage;
  if (!u.usageKnown) return { kind: 'unknown' };
  if (u.inputTokens === undefined || u.outputTokens === undefined) return { kind: 'partial' };
  if (!rate) return { kind: 'unpriced' };
  const counts = [
    u.inputTokens,
    u.outputTokens,
    u.cachedInputTokens ?? 0,
    u.cacheCreationInputTokens ?? 0,
    u.reasoningTokens ?? 0,
  ];
  if (counts.some((n) => !Number.isSafeInteger(n) || n < 0)) return { kind: 'partial' };
  const [incoming, outgoing, cached, made, reasoning] = counts.map((n) => BigInt(n)) as [
    bigint,
    bigint,
    bigint,
    bigint,
    bigint,
  ];
  const anthropic = a.protocol === 'anthropic-messages';
  if ((!anthropic && cached > incoming) || (!anthropic && made > 0n)) return { kind: 'partial' };
  if (made > 0n && rate.cacheWrite === undefined) return { kind: 'unpriced' };
  const input = anthropic ? incoming : incoming - cached;
  const output = a.protocol === 'gemini-native' ? outgoing + reasoning : outgoing;
  return {
    kind: 'priced',
    pico:
      input * priceUnits(rate.input) +
      output * priceUnits(rate.output) +
      cached * priceUnits(rate.cacheRead) +
      made * priceUnits(rate.cacheWrite ?? 0),
  };
}
