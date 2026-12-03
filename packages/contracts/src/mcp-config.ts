export const mcpClients = ['antigravity', 'claude-desktop', 'codex', 'cursor', 'opencode'] as const;
export type McpClient = (typeof mcpClients)[number];

export interface McpLaunch {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

/** Launch arguments stay separate so clients can pass paths with spaces directly to the process. */
export function mcpConfigSnippet(client: McpClient, launch: McpLaunch, workspacePath?: string): string {
  if (!mcpClients.includes(client)) throw Error('未知 MCP 客户端。');
  const { command, args: base, env } = launch;
  if (!command || base.at(-1) !== 'mcp-serve') throw Error('缺少有效的 Porta 启动命令。');
  if (Object.entries(env ?? {}).some(([k, v]) => k !== 'ELECTRON_RUN_AS_NODE' || v !== '1'))
    throw Error('启动配置包含未登记的环境变量。');
  const args = workspacePath ? [...base, '--workspace', workspacePath] : [...base];
  for (const token of [command, ...args]) {
    if (/[\u0000-\u001f\u007f]/u.test(token)) throw Error('启动路径含控制字符。');
    if (
      (client === 'opencode' && /\{(?:env|file):/i.test(token)) ||
      (client === 'cursor' && token.includes('${'))
    )
      throw Error('客户端会展开路径中的变量，请使用不含变量标记的目录。');
  }
  const electron = env?.ELECTRON_RUN_AS_NODE === '1';
  if (client === 'codex') {
    const lines = [
      '[mcp_servers.porta]',
      'command = ' + JSON.stringify(command),
      'args = ' + JSON.stringify(args),
    ];
    if (electron) lines.push('', '[mcp_servers.porta.env]', 'ELECTRON_RUN_AS_NODE = "1"');
    return lines.join('\n');
  }
  if (client === 'opencode') {
    const porta = { type: 'local', command: [command, ...args], ...(electron ? { environment: env } : {}) };
    return JSON.stringify({ mcp: { servers: { porta } } }, null, 2);
  }
  return JSON.stringify({ mcpServers: { porta: { command, args, ...(electron ? { env } : {}) } } }, null, 2);
}
