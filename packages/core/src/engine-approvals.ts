import path from 'node:path';
import { z } from 'zod';
import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
import type { ApprovalRequest } from '@hlhaya-porta/contracts';
import type { WireEvent } from './engine-rpc.js';

export type EngineApproval = Pick<ApprovalRequest, 'kind' | 'title' | 'summary' | 'payload'>;
const changes = z
  .array(
    z.object({
      path: z.string().min(1),
      diff: z.string().max(160000),
      kind: z.object({ type: z.enum(['add', 'delete', 'update']), move_path: z.string().nullish() }),
    }),
  )
  .min(1)
  .max(16);
export async function reviewEngineItem(bus: CapabilityBus, event: WireEvent, item?: Record<string, unknown>) {
  await bus.workspace.verify();
  const root = bus.workspace.root;
  const p = event.params;
  if (event.method === 'item/fileChange/requestApproval') {
    if (p.grantRoot || item?.type !== 'fileChange') return;
    const list = changes.parse(item.changes);
    const paths = new Map<string, string | null>();
    for (const file of list) {
      for (const name of [file.path, file.kind.move_path].filter((s): s is string => !!s)) {
        const relative = path.relative(root, path.resolve(root, name)).replaceAll('\\', '/');
        if (!relative || relative.startsWith('../') || path.isAbsolute(relative)) return;
        if (!paths.has(relative)) paths.set(relative, await bus.workspace.currentHash(relative));
      }
    }
    const info: EngineApproval = {
      kind: 'file-diff',
      title: 'Codex 引擎申请修改文件',
      summary: [...paths.keys()].join(', '),
      payload: {
        engine: 'codex-app-server',
        changes: list,
        files: [...paths.keys()],
        diff: list.map((c) => c.diff).join('\n'),
      },
    };
    return {
      info,
      verify: async () => {
        await bus.workspace.verify();
        for (const [p, hash] of paths) if ((await bus.workspace.currentHash(p)) !== hash) return false;
        return true;
      },
    };
  }
  if (
    p.kind !== 'command' ||
    p.networkApprovalContext ||
    item?.type !== 'commandExecution' ||
    (item.command !== undefined && item.command !== p.command) ||
    p.proposedNetworkPolicyAmendments ||
    typeof p.command !== 'string' ||
    typeof p.cwd !== 'string' ||
    path.resolve(p.cwd) !== root
  )
    return;
  // 只承认宿主登记的无 shell 检查命令。远端不得以一次批准换取管道、重定向或通配规则。
  // proposedExecpolicyAmendment 是官方提供的可选后续规则。回执只允许一次性 accept 或 decline。
  const profile = bus.approvedCommand(p.command);
  if (!profile) return;
  const info: EngineApproval = {
    kind: 'shell-exec',
    title: 'Codex 引擎申请执行已登记检查',
    summary: profile.label,
    payload: { engine: 'codex-app-server', program: profile.program, args: profile.args, cwd: root },
  };
  return {
    info,
    verify: async () => {
      await bus.workspace.verify();
      return true;
    },
  };
}
