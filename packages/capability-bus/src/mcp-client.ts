import path from 'node:path';
import { z } from 'zod';
import type { ExtensionTool, ModelToolDefinition, ToolExecutionOutput } from '@hlhaya-porta/contracts';
import { CapabilityFault, requireOk } from './file-data.js';
import { remoteName, protocolVersion, type McpTransport, type McpServerConfig } from './mcp-config.js';
import { StdioMcp } from './mcp-stdio.js';
import { HttpMcp } from './mcp-http.js';

const toolRow = z.object({
  name: remoteName,
  description: z.string().max(8192).optional(),
  inputSchema: z.looseObject({ type: z.literal('object') }),
});
const toolPage = z.object({
  tools: z.array(toolRow).max(128),
  nextCursor: z.string().min(1).max(1024).optional(),
});
const callResult = z.object({
  isError: z.boolean().optional(),
  content: z.array(z.looseObject({ type: z.string() })).max(100),
});
export type RegisteredTool = { public: ExtensionTool; model: ModelToolDefinition };
export class McpClient {
  readonly tools = new Map<string, RegisteredTool>();
  private wire: McpTransport;
  private sequence = 0;
  private lifetime = new AbortController();
  get closed() {
    return this.wire.closed;
  }
  constructor(readonly config: McpServerConfig) {
    this.wire =
      config.transport === 'stdio'
        ? new StdioMcp(config, path.dirname(config.program))
        : new HttpMcp(config.endpoint);
  }
  private async request(
    method: string,
    params: Record<string, unknown>,
    withId: boolean,
    outer?: AbortSignal,
  ) {
    const signals = [this.lifetime.signal, AbortSignal.timeout(12_000)];
    if (outer) signals.push(outer);
    const signal = AbortSignal.any(signals);
    try {
      const result = await this.wire.exchange(
        { jsonrpc: '2.0', method, params, ...(withId ? { id: ++this.sequence } : {}) },
        signal,
      );
      signal.throwIfAborted();
      return result;
    } catch (e) {
      if (signal.aborted) {
        await this.close();
        throw new CapabilityFault('MCP_REQUEST_ABORTED');
      }
      if (e instanceof CapabilityFault) throw e;
      throw new CapabilityFault('MCP_PROTOCOL');
    }
  }
  async discover() {
    try {
      const init = z.object({
        protocolVersion: z.enum([protocolVersion, '2025-03-26']),
        capabilities: z.object({ tools: z.object({}) }),
      });
      const negotiated = init.parse(
        await this.request(
          'initialize',
          { protocolVersion, capabilities: {}, clientInfo: { name: 'hlhaya-porta', version: '1' } },
          true,
        ),
      );
      this.wire.negotiate?.(negotiated.protocolVersion);
      await this.request('notifications/initialized', {}, false);
      const cursors = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = toolPage.parse(await this.request('tools/list', cursor ? { cursor } : {}, true));
        for (const t of page.tools) {
          const name = 'mcp_' + this.config.id + '__' + t.name;
          requireOk(
            !this.tools.has(name) && this.tools.size < 128 && JSON.stringify(t.inputSchema).length <= 16_384,
            'MCP_DIRECTORY_LIMIT',
          );
          const summary = (t.description ?? t.name).replace(/\s+/g, ' ').trim().slice(0, 180);
          this.tools.set(name, {
            public: {
              name,
              remoteName: t.name,
              summary,
              loadingMode: 'deferred',
              requiresApproval: !this.config.readOnlyTools.includes(t.name),
            },
            model: { name, description: t.description ?? t.name, inputSchema: t.inputSchema },
          });
        }
        cursor = page.nextCursor;
        if (cursor) {
          requireOk(!cursors.has(cursor) && cursors.size < 8, 'MCP_DIRECTORY_LIMIT');
          cursors.add(cursor);
        }
      } while (cursor);
    } catch (e) {
      await this.close();
      throw e;
    }
  }
  async call(
    tool: RegisteredTool,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<ToolExecutionOutput> {
    requireOk(this.tools.get(tool.public.name) === tool && !this.closed, 'MCP_TOOL_GONE');
    const raw = callResult.parse(
      await this.request('tools/call', { name: tool.public.remoteName, arguments: args }, true, signal),
    );
    const plain = raw.content.flatMap((part) =>
      part.type === 'text' && typeof part.text === 'string' ? [part.text] : [],
    );
    const text = plain.join('\n');
    return {
      summary: tool.public.name,
      content: text.slice(0, 24_000),
      isError: raw.isError ?? false,
      truncation: { truncated: text.length > 24_000 || plain.length !== raw.content.length },
    };
  }
  close() {
    this.lifetime.abort();
    this.tools.clear();
    return this.wire.close();
  }
}
