/** The Core ledger provides one local admission decision for every emitting producer. */
export interface BudgetAccess {
  denial(channel: string, group?: string): 'BUDGET_HARD_STOP' | 'BUDGET_IN_FLIGHT' | undefined;
  claim(channel: string, group?: string): { dispatch(): void; release(): void };
}
