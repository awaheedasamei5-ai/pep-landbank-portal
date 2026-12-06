import type { SupabaseClient } from "@supabase/supabase-js";
import type { DateRange, ExpensesReportRow, PaymentsReportRow } from "./use-finance-reports";

export const financeLedgerSnapshotEnabled = process.env.NEXT_PUBLIC_FINANCE_LEDGER_SNAPSHOT === "true";

type LedgerKind = "payments" | "expenses";
const MAX_ROWS = 12_000;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function obj(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return bad();
  return value as Record<string, unknown>;
}

function bad(): never {
  throw new Error("The Finance report could not be verified. Please try again.");
}

function string(value: unknown): string {
  return typeof value === "string" ? value : bad();
}

function nullableString(value: unknown): string | null {
  return value === null ? null : string(value);
}

function amount(value: unknown): number {
  if (typeof value !== "number" && !(typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value))) return bad();
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isSafeInteger(Math.round(n * 100))) return bad();
  return n;
}

export async function readFinanceLedgerSnapshot(
  sb: SupabaseClient, kind: "payments", range: DateRange, owner: string | undefined, signal: AbortSignal
): Promise<PaymentsReportRow[]>;
export async function readFinanceLedgerSnapshot(
  sb: SupabaseClient, kind: "expenses", range: DateRange, owner: string | undefined, signal: AbortSignal
): Promise<ExpensesReportRow[]>;
export async function readFinanceLedgerSnapshot(
  sb: SupabaseClient, kind: LedgerKind, range: DateRange, owner: string | undefined, signal: AbortSignal
): Promise<Array<PaymentsReportRow | ExpensesReportRow>> {
  signal.throwIfAborted();
  const scope = owner ? "mine" : "company";
  const { data, error } = await sb.rpc("finance_ledger_snapshot_v1", {
    p_kind: kind, p_from: range.start, p_to: range.end, p_scope: scope,
  }).abortSignal(signal);
  signal.throwIfAborted();
  if (error?.code === "54000") throw new Error("This Finance report is too large. Choose a shorter date range.");
  if (error) return bad();
  const result = obj(data);
  if (result.format !== 1 || result.kind !== kind || result.scope !== scope || result.ownerKey !== (owner ?? null) ||
      result.from !== range.start || result.to !== range.end || !Array.isArray(result.rows) ||
      result.rows.length > MAX_ROWS || result.rows.length !== result.rowCount) return bad();

  const seen = new Set<string>();
  return result.rows.map(raw => {
    const row = obj(raw);
    const id = string(row.id);
    const date = string(kind === "payments" ? row.paymentDate : row.expenseDate);
    if (!uuid.test(id) || seen.has(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        date < range.start || date > range.end) return bad();
    seen.add(id);
    const value = amount(row.amount);
    const method = nullableString(row.paymentMethod);
    const status = string(row.status);
    if (kind === "payments") {
      const agentKey = string(row.agentKey);
      if (owner !== undefined && agentKey !== owner) return bad();
      return { leadName: string(row.leadName), agentKey, amount: value, paymentMethod: method, status, paymentDate: date };
    }
    if (owner !== undefined && row.ownerKey !== owner) return bad();
    return { category: string(row.category), amount: value, paymentMethod: method ?? "—",
      status, expenseDate: date, loggedByName: nullableString(row.loggedByName) };
  });
}
