export type BudgetCommitment = { budget_id: string; committed: number | string };
export type BudgetVerifiedExpense = { budget_id: string; verified_expense: number | string };

export function completeBudgetRows<T>(response: { data: unknown; count: number | null; error: unknown }): T[] {
  if (response.error || !Array.isArray(response.data) || response.count !== response.data.length) {
    throw new Error("The budget screen could not verify all authorized records. Refresh before using these figures.");
  }
  return response.data as T[];
}

export function budgetCommitmentMap(rows: BudgetCommitment[]): Record<string, number> {
  return budgetAmountMap(
    rows.map((row) => ({ budget_id: row.budget_id, amount: row.committed })),
    "commitment",
  );
}

export function budgetVerifiedExpenseMap(rows: BudgetVerifiedExpense[]): Record<string, number> {
  return budgetAmountMap(
    rows.map((row) => ({ budget_id: row.budget_id, amount: row.verified_expense })),
    "expense",
  );
}

function budgetAmountMap(
  rows: { budget_id: string; amount: number | string }[],
  label: string,
): Record<string, number> {
  const amounts: Record<string, number> = Object.create(null);
  for (const row of rows) {
    const amount = Number(row.amount);
    if (
      !row.budget_id ||
      (typeof row.amount === "string" && !/^\d+(?:\.\d{1,2})?$/.test(row.amount)) ||
      !Number.isFinite(amount) ||
      amount < 0 ||
      amount > Number.MAX_SAFE_INTEGER / 100 ||
      Object.hasOwn(amounts, row.budget_id)
    ) {
      throw new Error(`The budget ${label} figures could not be verified. Refresh before using these figures.`);
    }
    amounts[row.budget_id] = amount;
  }
  return amounts;
}

