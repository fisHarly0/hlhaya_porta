import type { MemoryCommand } from '@hlhaya-porta/contracts';
import { operationReceipts } from '../../shared/operation-receipts';
type Create = Extract<MemoryCommand, { action: 'create' }>;
const receipt = operationReceipts('porta.pending-memory.');
export async function prepareCreate(id: string, command: Create): Promise<Create & { operationId: string }> {
  return {
    ...command,
    operationId: await receipt.prepare(id, [command.scope, command.category, command.content]),
  };
}
export const finishCreate = receipt.finish;
