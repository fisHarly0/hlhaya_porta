import { createInterface } from 'node:readline/promises';
import type { SwitchboardConfigPreview, SwitchboardState } from '@hlhaya-porta/contracts';
export type ManagementRequest = (p: string, data?: object) => Promise<unknown>;
const invalid = (): never => {
  throw Error('INVALID_COMMAND');
};
const id = /^[a-z0-9][a-z0-9_./:@+~-]{0,199}$/i;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export async function switchCommand(argv: string[], request: ManagementRequest) {
  const args = [...argv];
  const req = (op: string, p?: object) => request('/api/switchboard/' + op, p);
  if (args.length === 1 && ['cli-switch', 'quota'].includes(args[0]!)) {
    const state = (await req('state')) as SwitchboardState;
    return args[0] === 'quota'
      ? { groups: state.groups, cooldowns: state.cooldowns, windows: state.quotaWindows ?? [] }
      : { clients: state.clients, profiles: state.profiles, models: state.models };
  }
  if (args[0] === 'cli-switch' && args[1] === '--apply') {
    if (args.length !== 3 || !uuid.test(args[2]!)) return invalid();
    return req('apply-cli', { previewId: args[2] });
  }
  const yes = args.at(-1) === '--yes';
  if (yes) args.pop();
  let preview: SwitchboardConfigPreview;
  if (args[0] === 'profile' && args[1] === 'use' && args.length === 3) {
    if (!args[2]?.trim() || args[2].length > 64) return invalid();
    preview = (await req('preview-profile', { name: args[2] })) as SwitchboardConfigPreview;
  } else if (args[0] === 'cli-switch') {
    const [, client, target, flag, effort] = args;
    if (!['codex', 'claude', 'gemini', 'opencode', 'continue', 'aider'].includes(client ?? '') || !target || !id.test(target))
      return invalid();
    if (
      args.length !== 3 &&
      !(
        args.length === 5 &&
        target !== 'native' &&
        client !== 'continue' && client !== 'aider' &&
        flag === '--effort' &&
        ['low', 'medium', 'high', 'xhigh', 'max'].includes(effort ?? '')
      )
    )
      return invalid();
    preview = (await req('preview-cli', {
      changes: [
        target === 'native' ? { client, mode: 'native' } : { client, mode: 'gateway', model: target, effort },
      ],
    })) as SwitchboardConfigPreview;
  } else return invalid();
  if (!yes) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) return preview;
    process.stdout.write(JSON.stringify(preview.files, null, 2) + '\n');
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try {
      if (!/^(?:y|yes)$/i.test((await prompt.question('应用这些配置变更？ [y/N] ')).trim()))
        return { applied: false };
    } finally {
      prompt.close();
    }
  }
  return req('apply-cli', { previewId: preview.previewId });
}
