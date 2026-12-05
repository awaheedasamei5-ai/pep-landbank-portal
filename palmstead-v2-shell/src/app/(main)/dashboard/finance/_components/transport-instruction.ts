import type { TransportPdfInput } from "./transport-pdf";

export type TransportPayee = { profile_key: string; bank_name: string | null; bank_account_number: string | null };
export type TransportInstructionRow = {
  name: string;
  payoutDate: string;
  scheduledPesewas: number;
  recordedPaidPesewas: number;
  outstandingPesewas: number;
  bank: string;
  account: string;
  ready: boolean;
  reason: string;
};

export function maskTransportAccount(value: string | null): string {
  const account = value?.trim() ?? "";
  if (!account) return "Missing";
  return `${"X".repeat(Math.min(Math.max(account.length - 4, 0), 8))}${account.slice(-4)}`;
}

export function buildTransportInstructionRows(
  report: TransportPdfInput,
  payeesByProfile: Record<string, TransportPayee | undefined>,
): TransportInstructionRow[] {
  if (report.status !== "approved" || !report.reference) throw new Error("An approved, saved schedule is required.");
  if (report.rows.some((row) => !row.profileId || row.weeklyPesewas.length !== report.dates.length ||
    row.paidWeeklyPesewas?.length !== report.dates.length))
    throw new Error("The approved schedule has incomplete payment reconciliation.");
  return report.rows.flatMap((row) => report.dates.map((date, index) => {
    const scheduled = row.weeklyPesewas[index];
    const paid = row.paidWeeklyPesewas?.[index] ?? 0;
    if (!Number.isSafeInteger(scheduled) || !Number.isSafeInteger(paid) || paid < 0 || paid > scheduled)
      throw new Error("The approved schedule has inconsistent payment amounts.");
    const payee = payeesByProfile[row.profileId ?? ""];
    const bank = payee?.bank_name?.trim() ?? "";
    const account = payee?.bank_account_number?.trim() ?? "";
    const outstanding = scheduled - paid;
    let reason = "Verify before transfer";
    if (outstanding === 0) reason = "Already settled";
    else if (!bank || account.length < 6) reason = "Bank details incomplete";
    return { name: row.name, payoutDate: date, scheduledPesewas: scheduled,
      recordedPaidPesewas: paid, outstandingPesewas: outstanding,
      bank: bank || "Missing", account: maskTransportAccount(account),
      ready: outstanding > 0 && !!bank && account.length >= 6, reason };
  }));
}
