import type { TaskRow } from './native-ledger.js';
export function deliveryShas(row: TaskRow): string[] {
  const written = row.attempts.flatMap((a) => {
    const sha = a.writeIntent?.committedHead ?? a.snapshot?.deliveryCommit;
    return sha ? [sha] : [];
  });
  return [...new Set([...written, ...row.deliveries.map((d) => d.deliveryCommit)])];
}
