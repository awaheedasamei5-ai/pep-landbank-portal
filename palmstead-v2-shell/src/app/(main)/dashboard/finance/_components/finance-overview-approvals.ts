import type { OverviewAdvance, OverviewRequest } from "./finance-overview-spending";

export type PendingReceipt = { id: string; advance_id: string };

export function completePendingCount(response: { count: number | null; error: unknown }): number {
  if (response.error || typeof response.count !== "number" || !Number.isSafeInteger(response.count) || response.count < 0) {
    throw new Error("The Finance overview could not verify a pending approval count.");
  }
  return response.count;
}

export function pendingReceiptCount(
  receipts: PendingReceipt[], advances: OverviewAdvance[], requests: OverviewRequest[], staffId?: string,
): number {
  const advanceById = new Map(advances.map((row) => [row.id, row]));
  const requestById = new Map(requests.map((row) => [row.id, row]));
  return receipts.filter((receipt) => {
    const advance = advanceById.get(receipt.advance_id);
    const request = advance && requestById.get(advance.request_id);
    if (!request) throw new Error("A pending receipt has no visible source request; approval totals are unavailable.");
    return !staffId || request.requester_id === staffId;
  }).length;
}
