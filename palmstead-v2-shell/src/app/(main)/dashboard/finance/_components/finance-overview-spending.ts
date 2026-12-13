export type OverviewExpense = {
  amount: number;
  status: string;
  expense_date: string;
  category: string;
};

export type OverviewRetirement = {
  id: string;
  advance_id: string;
  amount: number;
  expense_date: string;
};

export type OverviewAdvance = { id: string; request_id: string };
export type OverviewRequest = { id: string; requester_id: string; category: string };

export type ApprovedSpend = {
  amount: number;
  expenseDate: string;
  category: string;
  source: "direct" | "retired_request";
};

// An advance is money handed to a custodian, not yet an expense. Count the
// accepted retirement exactly once, using its original expense date. Never
// sum accepted submission rows as well: each has a retirement_id for the same
// transaction.
export function approvedSpending(
  expenses: OverviewExpense[],
  retirements: OverviewRetirement[],
  advances: OverviewAdvance[],
  requests: OverviewRequest[],
  staffId?: string,
): ApprovedSpend[] {
  const advanceById = new Map(advances.map((row) => [row.id, row]));
  const requestById = new Map(requests.map((row) => [row.id, row]));
  const direct = expenses.filter((row) => row.status === "approved").map((row) => ({
    amount: Number(row.amount), expenseDate: row.expense_date,
    category: row.category, source: "direct" as const,
  }));
  const retired = retirements.filter((row) => {
    const advance = advanceById.get(row.advance_id);
    const request = advance && requestById.get(advance.request_id);
    if (!request) throw new Error("A retired expense has no visible source request; spending totals are unavailable.");
    return !staffId || request.requester_id === staffId;
  }).map((row) => {
    const request = requestById.get(advanceById.get(row.advance_id)!.request_id)!;
    return {
      amount: Number(row.amount), expenseDate: row.expense_date,
      category: `Request · ${request.category}`, source: "retired_request" as const,
    };
  });
  const result = [...direct, ...retired];
  if (result.some((row) => !Number.isFinite(row.amount) || row.amount <= 0)) {
    throw new Error("An approved expense has an invalid amount; spending totals are unavailable.");
  }
  return result;
}

