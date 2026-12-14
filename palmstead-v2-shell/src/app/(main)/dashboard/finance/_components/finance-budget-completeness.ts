export type BudgetCommitment = { budget_id: string; committed: number | string };

export function completeBudgetRows<T>(response: { data: unknown; count: number | null; error: unknown }): T[] {
  if (response.error || !Array.isArray(response.data) || response.count !== response.data.length) {
    throw new Error("The budget screen could not verify all authorized records. Refresh before using these figures.");
  }
  return response.data as T[];
}

export function budgetCommitmentMap(rows: BudgetCommitment[]): Record<string, number> {
  const amounts: Record<string, number> = Object.create(null);
  for (const row of rows) {
    const amount = Number(row.committed);
    if (!row.budget_id || !Number.isFinite(amount) || amount < 0 || Object.hasOwn(amounts, row.budget_id)) {
      throw new Error("The budget commitment figures could not be verified. Refresh before using these figures.");
    }
    amounts[row.budget_id] = amount;
  }
  return amounts;
}

