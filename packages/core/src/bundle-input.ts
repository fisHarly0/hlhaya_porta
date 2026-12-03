import { z } from 'zod';
import { groupSchema, presetUrl } from '@hlhaya-porta/relay-gateway';

const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
const model = z.string().regex(/^[\w][\w./:@+~-]{0,199}$/);
const effort = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);
const change = z
  .strictObject({
    client: z.enum(['codex', 'claude', 'gemini', 'opencode', 'continue', 'aider']),
    mode: z.enum(['native', 'gateway']),
    model: model.optional(),
    effort: effort.optional(),
  })
  .refine((c) =>
    c.mode === 'native'
      ? !c.model && !c.effort
      : Boolean(c.model) &&
        (!c.effort ||
          (!['continue', 'aider'].includes(c.client) && !(c.client === 'codex' && c.effort === 'max'))),
  );
const disallowedKey =
  /^(?:__proto__|prototype|constructor|api[-_]?key|access[-_]?token|authorization|credential(?:ref)?|password|secret)$/i;
const endpoint = z
  .string()
  .max(2048)
  .refine((s) => {
    try {
      const u = presetUrl(s);
      return !/[%?#]/.test(s) && !s.includes('@') && u.href.length <= 2048;
    } catch {
      return false;
    }
  });
const channel = z.strictObject({
  id,
  name: z.string().trim().min(1).max(128),
  baseUrl: endpoint,
  protocol: z.enum(['openai-chat', 'openai-responses', 'anthropic-messages', 'gemini-native']),
  enabled: z.boolean(),
  models: z.array(model).min(1).max(256),
  modelMapping: z
    .record(model, model)
    .refine((m) => Object.keys(m).length <= 256 && Object.keys(m).every((k) => !disallowedKey.test(k)))
    .optional(),
});
const profile = z
  .strictObject({ name: z.string().trim().min(1).max(64), changes: z.array(change).min(1).max(6) })
  .refine((p) => new Set(p.changes.map((c) => c.client)).size === p.changes.length);
const sensitive =
  /porta-gw-|(?:^|[^a-z0-9])(?:sk-[a-z0-9]|AIza[\w-]{15}|gh[pousr]_[a-z0-9]|Bearer\s|eyJ[\w-]{8,}\.)(?:[^\s]*)|(?:^|[\s=])[a-z]:[\\/]|\\\\|(?:^|\s)(?:~[\\/]|\/(?:Users|home|mnt|private|tmp)\/)|(?:[\u0000-\u001f\u007f])/i;
function portable(value: unknown, depth = 0, field?: string): boolean {
  if (depth > 10) return false;
  if (typeof value === 'string') {
    if (
      sensitive.test(value) ||
      /(?:authorization|api[ _-]?key|access[ _-]?token|password|secret)\s*[:=]\s*\S/i.test(value)
    )
      return false;
    if (field !== 'baseUrl' && /(?:[a-z][a-z0-9+.-]*:\/\/|(?:^|\s)\/[^\s/]([^\s]*\/)?)/i.test(value))
      return false;
    return true;
  }
  if (Array.isArray(value)) return value.every((v) => portable(v, depth + 1));
  if (value && typeof value === 'object')
    return Object.entries(value).every(
      ([k, v]) => !sensitive.test(k) && !disallowedKey.test(k) && portable(v, depth + 1, k),
    );
  return true;
}
export const configBundleInput = z
  .unknown()
  .refine((v) => portable(v))
  .pipe(
    z
      .strictObject({
        version: z.literal(1),
        channels: z.array(channel).max(128),
        groups: z.array(groupSchema).max(128),
        profiles: z.array(profile).max(128),
      })
      .refine(
        (b) =>
          portable(b) &&
          new Set(b.channels.map((c) => c.id)).size === b.channels.length &&
          new Set(b.groups.map((g) => g.id)).size === b.groups.length &&
          new Set(b.profiles.map((p) => p.name)).size === b.profiles.length,
        'INVALID_CONFIG_BUNDLE',
      ),
  );
