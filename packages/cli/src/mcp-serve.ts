import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { mcpCanvasApplyShape, mcpCanvasReadShape } from './mcp-canvas-schema.js';

declare const __PORTA_CLI_VERSION__: string;
type Request = (path: string, data?: object, signal?: AbortSignal) => Promise<unknown>;
const limit = z.number().int().min(1).max(50).optional();
const query = z.string().max(512).optional();
const sessionId = z.uuid().optional();
const empty = z.strictObject({});
const tools = {
  porta_overview: ['查看守护进程、渠道健康和预算摘要', empty],
  porta_list_profiles: ['列出本机已保存的 CLI 配置快照名称', empty],
  porta_apply_profile: [
    '预览具名配置；提供本次预览 ID 才能确认应用',
    z.strictObject({
      name: z.string().trim().min(1).max(64),
      previewId: z.uuid().optional(),
    }),
  ],
  porta_memory_search: [
    '检索当前授权工作区可见的记忆',
    z.strictObject({
      query,
      sessionId,
      includeGlobalUser: z.boolean().optional(),
      limit,
    }),
  ],
  porta_memory_write: [
    '按明确作用域写入记忆；重复请求使用同一操作 ID',
    z.strictObject({
      scope: z.enum(['repo', 'global-user', 'session']),
      category: z.enum(['preference', 'environment', 'decision', 'failed-attempt', 'constraint']),
      content: z.string().trim().min(1).max(8000),
      operationId: z.uuid(),
      sessionId,
    }),
  ],
  porta_git_saves: [
    '读取当前工作区的 Git 存档及分页游标',
    z.strictObject({
      limit,
      cursor: z.string().min(1).max(4096).optional(),
    }),
  ],
  porta_file_ledger: [
    '列出当前工作区已登记的文件变更',
    z.strictObject({
      relativePath: z.string().min(1).max(1024).optional(),
      limit,
    }),
  ],
  porta_workspace_aoci: ['读取当前工作区的索引状态与四类漂移数', empty],
  porta_schedules_pending: ['查询当前工作区尚待确认的巡检提案', z.strictObject({ limit })],
  porta_session_summaries: ['查询当前工作区有限的脱敏会话摘要', z.strictObject({ query, limit })],
  porta_canvas_read: ['读取当前授权工作区无限画布的节点、连线、视口与修订号快照', z.strictObject(mcpCanvasReadShape)],
  porta_canvas_apply: ['对当前授权工作区无限画布原子应用 13 类语义操作批次并返回最新修订号与逆操作栈', z.strictObject(mcpCanvasApplyShape)],
} as const;
type Name = keyof typeof tools;
const globalTools = new Set<Name>(['porta_overview', 'porta_list_profiles', 'porta_apply_profile']);
const opened = z.strictObject({ bindingId: z.uuid(), workspaceBound: z.boolean() });

function failed(error: unknown) {
  const reason =
    error instanceof Error && /^[A-Z_]{2,60}$/.test(error.message) ? error.message : 'DAEMON_UNAVAILABLE';
  return { isError: true, content: [{ type: 'text' as const, text: reason }] };
}

export async function serve(workspace: string | undefined, request: Request) {
  const binding = opened.parse(await request('/api/mcp/open', workspace ? { workspace } : {}));
  const stop = new AbortController();
  const server = new Server(
    { name: 'porta', version: __PORTA_CLI_VERSION__ },
    { capabilities: { tools: {} } },
  );
  const transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 256 * 1024 });
  const enabled = (Object.keys(tools) as Name[]).filter(
    (name) => binding.workspaceBound || globalTools.has(name),
  );
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: enabled.map((name) => {
      const [description, schema] = tools[name];
      const { $schema: _, ...inputSchema } = z.toJSONSchema(schema, { target: 'draft-7' });
      return { name, description, inputSchema: inputSchema as Tool['inputSchema'] };
    }),
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, extra) => {
    const name = params.name as Name;
    if (!enabled.includes(name)) return failed(Error('TOOL_NOT_AVAILABLE'));
    const parsed = tools[name][1].safeParse(params.arguments ?? {});
    if (!parsed.success) return failed(Error('INVALID_TOOL_ARGUMENTS'));
    try {
      const result = await request(
        '/api/mcp/call',
        { bindingId: binding.bindingId, tool: name, args: parsed.data },
        AbortSignal.any([extra.signal, stop.signal]),
      );
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw Error('INVALID_TOOL_RECEIPT');
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result) }],
        structuredContent: result as Record<string, unknown>,
      };
    } catch (e) {
      return failed(e);
    }
  });
  let finish!: () => void;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  server.onclose = finish;
  process.stdin.once('end', finish);
  process.stdin.once('close', finish);
  process.stdin.once('error', finish);
  process.once('SIGINT', finish);
  process.once('SIGTERM', finish);
  try {
    if (binding.workspaceBound !== Boolean(workspace)) throw Error('INVALID_WORKSPACE_BINDING');
    await server.connect(transport);
    if (process.stdin.readableEnded || process.stdin.destroyed) finish();
    await done;
  } finally {
    stop.abort();
    process.stdin.off('end', finish);
    process.stdin.off('close', finish);
    process.stdin.off('error', finish);
    process.off('SIGINT', finish);
    process.off('SIGTERM', finish);
    try {
      await server.close();
    } finally {
      await request('/api/mcp/close', { bindingId: binding.bindingId }, AbortSignal.timeout(2000)).catch(
        () => {},
      );
    }
  }
}
