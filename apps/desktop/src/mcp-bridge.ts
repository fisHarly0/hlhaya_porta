import { clipboard } from 'electron';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { mcpConfigSnippet, type McpLaunch } from '@hlhaya-porta/contracts';

type Bind = <T extends unknown[]>(
  name: string,
  args: z.ZodType<T>,
  action: (...values: NoInfer<T>) => unknown,
) => void;
const client = z.enum(['antigravity', 'claude-desktop', 'codex', 'cursor', 'opencode']);
const root = z.string().min(1).max(32767).refine((p) => path.isAbsolute(p) && !/[\u0000-\u001f]/.test(p));
const roots = z.array(z.object({ rootPath: root }));

async function launch(): Promise<McpLaunch> {
  // 开发构建和发行布局均将 desktop 与 cli 放在同一层，入口不依赖 PATH 或当前目录。
  const entry = await realpath(fileURLToPath(new URL('../../cli/dist/main.js', import.meta.url)));
  return { command: process.execPath, args: [entry, 'mcp-serve'], env: { ELECTRON_RUN_AS_NODE: '1' } };
}

export function installMcpBridge(bind: Bind, listRoots: () => Promise<unknown>) {
  bind('mcpLaunch', z.tuple([]), launch);
  bind('copyMcpConfig', z.tuple([client, root.optional()]), async (id, workspacePath?: string) => {
    const spec = await launch();
    if (workspacePath !== undefined) {
      // Core 在列出根时重新核验目录身份；只允许复制它原样返回的授权路径。
      const current = roots.parse(await listRoots());
      if (!current.some((workspace) => workspace.rootPath === workspacePath)) throw Error('WORKSPACE_NOT_AUTHORIZED');
    }
    clipboard.writeText(mcpConfigSnippet(id, spec, workspacePath));
  });
}
