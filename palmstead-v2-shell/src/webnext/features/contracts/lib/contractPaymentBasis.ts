/** A contract-only payment summary. This module never reads or writes Finance. */
type CediInput = number | string;
export type ContractPaymentPurpose = "deposit" | "installment" | "partial";

export type ContractLedgerRow = {
  id: string;
  leadId: string;
  status: string | null | undefined;
  amount: CediInput;
  // Optional only for callers without a separately mapped timestamp. A
  // voided row never counts even if an old receipt number is still present.
  voidedAt?: string | null;
};

export type ContractLedgerSnapshot = {
  leadId: string;
  // "verified" is a claim about a fresh, authorized and complete read.
  // A cached usePayments(...) result or an empty RLS-filtered response
  // without separate lead access verification is not evidence of completeness.
  completeness: "verified" | "unverified";
  rows: readonly ContractLedgerRow[];
  leadPaidTotal: CediInput;
  checkedAt: string;
};

export type ContractPaymentBasis =
  | { kind: "ledger"; snapshot: ContractLedgerSnapshot; purpose?: ContractPaymentPurpose }
  | { kind: "manual"; paidAmount: CediInput; purpose?: ContractPaymentPurpose; reason?: string };

type PaymentHoldCode =
  | "invalid-price"
  | "invalid-manual-amount"
  | "manual-reason-required"
  | "ledger-unverified"
  | "ledger-mismatch"
  | "overpaid"
  | "invalid-purpose";

export type ContractPaymentResult =
  | { kind: "review_required"; code: PaymentHoldCode }
  | {
      kind: "ready";
      source: "approved-ledger" | "manual-linked" | "manual-standalone";
      state: "unpaid" | "deposit" | "installment" | "partial" | "paid-in-full";
      totalPesewas: number;
      paidPesewas: number;
      balancePesewas: number;
      checkedAt?: string;
      manualReason?: string;
      /** In-memory comparison only: contains approved ledger row IDs and amounts. */
      comparisonKey: string;
      /** Fact-qualified display text; never writes or certifies a Finance receipt. */
      summary: string;
    };

const MAX_PESEWAS = 999_999_999_999;
const currency = new Intl.NumberFormat("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const NON_POSTED_STATUSES = new Set(["pending", "declined", "needs_correction", "voided"]);

export function parseContractCediToPesewas(value: CediInput): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  // No signs, scientific notation, commas, locale ambiguity or sub-pesewa rounding.
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(String(value).trim());
  if (!match) return null;
  const amount = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return amount <= MAX_PESEWAS ? amount : null;
}

export function formatContractPaymentCedi(pesewas: number): string {
  return "GH₵" + currency.format(pesewas / 100);
}

function hold(code: PaymentHoldCode): ContractPaymentResult {
  return { kind: "review_required", code };
}

function validTimestamp(value: string): boolean {
  return typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

export function resolveContractPayment({
  agreedTotal, leadId, basis,
}: {
  agreedTotal: CediInput;
  leadId?: string;
  basis: ContractPaymentBasis;
}): ContractPaymentResult {
  const totalPesewas = parseContractCediToPesewas(agreedTotal);
  if (totalPesewas == null || totalPesewas === 0) return hold("invalid-price");
  let paidPesewas: number;
  let source: Extract<ContractPaymentResult, { kind: "ready" }>["source"];
  let checkedAt: string | undefined;
  let manualReason: string | undefined;
  const approvedRows: Array<[string, number]> = [];

  if (basis.kind === "manual") {
    source = leadId ? "manual-linked" : "manual-standalone";
    const parsed = parseContractCediToPesewas(basis.paidAmount);
    if (parsed == null) return hold("invalid-manual-amount");
    manualReason = basis.reason?.trim() || undefined;
    if (leadId && !manualReason) return hold("manual-reason-required");
    paidPesewas = parsed;
  } else {
    source = "approved-ledger";
    const { snapshot } = basis;
    if (!leadId || snapshot.leadId !== leadId || snapshot.completeness !== "verified"
      || !validTimestamp(snapshot.checkedAt)) return hold("ledger-unverified");
    checkedAt = snapshot.checkedAt;
    const ids = new Set<string>();
    paidPesewas = 0;
    for (const row of snapshot.rows) {
      if (!row.id || row.leadId !== leadId || ids.has(row.id)) return hold("ledger-unverified");
      ids.add(row.id);
      if (row.status === "approved") {
        const value = parseContractCediToPesewas(row.amount);
        if (row.voidedAt || value == null || value === 0) return hold("ledger-unverified");
        paidPesewas += value;
        if (paidPesewas > MAX_PESEWAS) return hold("ledger-unverified");
        approvedRows.push([row.id, value]);
      } else if (!row.status || !NON_POSTED_STATUSES.has(row.status)) {
        return hold("ledger-unverified");
      }
    }
    const cachedTotal = parseContractCediToPesewas(snapshot.leadPaidTotal);
    if (cachedTotal === null || paidPesewas !== cachedTotal) return hold("ledger-mismatch");
    approvedRows.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  }

  // Do not silently turn a mismatch with the contract price into "full payment."
  if (paidPesewas > totalPesewas) return hold("overpaid");
  const balancePesewas = totalPesewas - paidPesewas;
  const purpose = basis.purpose ?? "partial";
  if (!["deposit", "installment", "partial"].includes(purpose)) return hold("invalid-purpose");
  if ((paidPesewas === 0 || balancePesewas === 0) && purpose !== "partial") return hold("invalid-purpose");
  const state = paidPesewas === 0 ? "unpaid" : balancePesewas === 0 ? "paid-in-full" : purpose;
  const paid = formatContractPaymentCedi(paidPesewas);
  const balance = formatContractPaymentCedi(balancePesewas);
  const prefix = source === "approved-ledger" ? "Finance records:" : "Amount declared for this contract (not Finance verified):";
  const summary = state === "unpaid"
    ? prefix + " no payment recorded. Balance: " + balance + "."
    : state === "paid-in-full"
      ? prefix + " full payment of " + paid + ". Balance: " + balance + "."
      : prefix + " " + paid + " recorded as " + (state === "installment" ? "an installment payment" : state === "deposit" ? "a deposit" : "a partial payment") + ". Balance: " + balance + ".";
  return {
    kind: "ready",
    source,
    state,
    totalPesewas,
    paidPesewas,
    balancePesewas,
    checkedAt,
    manualReason,
    // Ignore read time and non-posted changes. Replacements with the same
    // amount still need a renewed review because approval evidence changed.
    comparisonKey: JSON.stringify([source, leadId ?? null, totalPesewas, paidPesewas, state, manualReason ?? null, approvedRows]),
    summary,
  };
}

export function sameContractPayment(
  reviewed: ContractPaymentResult,
  current: ContractPaymentResult,
): boolean {
  return reviewed.kind === "ready" && current.kind === "ready" && reviewed.comparisonKey === current.comparisonKey;
}
