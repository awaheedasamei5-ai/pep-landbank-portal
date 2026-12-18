export type MonthlyActual = {
  budget_id: string;
  month_number: number;
  plan_amount: number | string | null;
  staff_receipt_amount: number | string | null;
  vendor_bill_amount: number | string | null;
  staff_receipt_count: number;
  vendor_bill_count: number;
  unreconciled_staff_count: number;
  unreconciled_vendor_count: number;
};

export type CheckedMonthlyActual = Omit<
  MonthlyActual,
  "plan_amount" | "staff_receipt_amount" | "vendor_bill_amount"
> & {
  plan_amount: number | null;
  staff_receipt_amount: number | null;
  vendor_bill_amount: number | null;
};

function checkedMoney(value: number | string | null): number | null {
  if (value === null) return null;
  if (typeof value === "string" && !/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error("Invalid monthly amount.");
  const amount = Number(value);
  if (
    !Number.isFinite(amount) ||
    amount < 0 ||
    !Number.isSafeInteger(Math.round(amount * 100)) ||
    amount !== Math.round(amount * 100) / 100
  )
    throw new Error("Invalid monthly amount.");
  return amount;
}

export function checkedMonthlyActuals(rows: MonthlyActual[], activeBudgetIds: string[]) {
  const validIds = new Set(activeBudgetIds);
  const result: Record<string, CheckedMonthlyActual[]> = Object.create(null);
  for (const row of rows) {
    if (
      !validIds.has(row.budget_id) ||
      !Number.isInteger(row.month_number) ||
      row.month_number < 1 ||
      row.month_number > 12 ||
      ![
        row.staff_receipt_count,
        row.vendor_bill_count,
        row.unreconciled_staff_count,
        row.unreconciled_vendor_count,
      ].every((n) => Number.isSafeInteger(Number(n)) && Number(n) >= 0)
    ) {
      throw new Error("The monthly actuals could not be verified. Refresh before using them.");
    }
    const checked = {
      ...row,
      plan_amount: checkedMoney(row.plan_amount),
      staff_receipt_amount: checkedMoney(row.staff_receipt_amount),
      vendor_bill_amount: checkedMoney(row.vendor_bill_amount),
    };
    if (
      checked.unreconciled_staff_count > checked.staff_receipt_count ||
      checked.unreconciled_vendor_count > checked.vendor_bill_count ||
      (checked.unreconciled_staff_count > 0 && checked.staff_receipt_amount !== null) ||
      (checked.unreconciled_vendor_count > 0 && checked.vendor_bill_amount !== null)
    ) {
      throw new Error("The monthly posting review disagrees with the expense amounts.");
    }
    const group = result[row.budget_id] ?? [];
    if (group.some((item) => item.month_number === row.month_number)) throw new Error("Duplicate budget month.");
    group.push(checked);
    result[row.budget_id] = group;
  }
  for (const id of activeBudgetIds) {
    if (result[id]?.length !== 12) throw new Error("The monthly actuals are incomplete. Refresh before using them.");
    result[id].sort((a, b) => a.month_number - b.month_number);
  }
  return result;
}

export function periodTotals(rows: CheckedMonthlyActual[]) {
  const plan = rows.every((row) => row.plan_amount !== null)
    ? rows.reduce((sum, row) => sum + (row.plan_amount ?? 0), 0)
    : null;
  const staff = rows.every((row) => row.staff_receipt_amount !== null)
    ? rows.reduce((sum, row) => sum + (row.staff_receipt_amount ?? 0), 0)
    : null;
  const vendor = rows.every((row) => row.vendor_bill_amount !== null)
    ? rows.reduce((sum, row) => sum + (row.vendor_bill_amount ?? 0), 0)
    : null;
  const actual = staff !== null && vendor !== null ? staff + vendor : null;
  return { plan, staff, vendor, actual, variance: plan !== null && actual !== null ? plan - actual : null };
}

