import path from 'node:path';
import { z } from 'zod';

export const serverId = z.string().regex(/^[a-z][a-z0-9-]{0,19}$/);
export const remoteName = z.string().regex(/^[a-zA-Z0-9_-]{1,38}$/);
const common = {
  id: serverId,
  label: z.string().trim().min(1).max(100),
  enabled: z.boolean().default(false),
  readOnlyTools: z.array(remoteName).max(64).default([]),
};
export const mcpServerSchema = z.discriminatedUnion('transport', [
  z.strictObject({
    ...common,
    transport: z.literal('stdio'),
    program: z.string().refine(path.isAbsolute),
    args: z.array(z.string().max(4096)).max(32).default([]),
  }),
  z.strictObject({
    ...common,
    transport: z.literal('http'),
    endpoint: z.url().refine((text) => {
      const u = new URL(text);
      return (
        !u.username &&
        !u.password &&
        !u.hash &&
        !u.search &&
        (u.protocol === 'https:' || (u.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(u.hostname)))
      );
    }),
  }),
]);
export type McpServerConfig = z.infer<typeof mcpServerSchema>;
export type HostMcpConfig = z.input<typeof mcpServerSchema>;
export const protocolVersion = '2025-06-18';
export const maxMessageBytes = 512 * 1024;
export interface RpcFrame {
  jsonrpc: '2.0';
  method: string;
  params?: Record<string, unknown>;
  id?: number;
}
export interface McpTransport {
  negotiate?(version: string): void;
  exchange(frame: RpcFrame, signal: AbortSignal): Promise<unknown>;
  close(): Promise<void>;
  readonly closed: boolean;
}
