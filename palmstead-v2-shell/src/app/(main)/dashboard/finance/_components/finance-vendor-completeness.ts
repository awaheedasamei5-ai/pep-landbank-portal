export type CompletePage<T> = {
  data: T[] | null;
  count: number | null;
  error: { message: string } | null;
};

const pageSize = 200;
const maximumRows = 5_000;

export async function readCompleteVendorRows<T>(
  label: string,
  readPage: (from: number, to: number) => Promise<CompletePage<T>>,
  identify: (row: T) => string,
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let expectedCount: number | null = null;

  do {
    const page = await readPage(rows.length, rows.length + pageSize - 1);
    if (page.error) throw new Error(`${label}: ${page.error.message}`);
    if (page.count === null || !Number.isSafeInteger(page.count) || page.count < 0 || page.count > maximumRows) {
      throw new Error(
        `${label}: the complete record count is unavailable or exceeds ${maximumRows}. Totals are withheld.`,
      );
    }
    expectedCount ??= page.count;
    const expectedLength = Math.min(pageSize, expectedCount - rows.length);
    if (page.count !== expectedCount || !page.data || page.data.length !== expectedLength) {
      throw new Error(
        `${label}: records changed or a page was incomplete. Totals are withheld; refresh and try again.`,
      );
    }
    for (const row of page.data) {
      const id = identify(row);
      if (!id || seen.has(id)) throw new Error(`${label}: duplicate or missing record ID. Totals are withheld.`);
      seen.add(id);
      rows.push(row);
    }
  } while (rows.length < (expectedCount ?? 0));

  return rows;
}

export type VendorBillAmount = { id: string; amount: number; status: string };
export type VendorPaymentAmount = { id: string; bill_id: string; amount: number };

function cents(value: number, label: string) {
  const result = Math.round(Number(value) * 100);
  if (!Number.isSafeInteger(result) || result < 0)
    throw new Error(`${label}: invalid amount. Payable totals are withheld.`);
  return result;
}

export function vendorPaidCents(
  bills: VendorBillAmount[],
  payments: VendorPaymentAmount[],
  reversedPaymentIds: ReadonlySet<string>,
): Map<string, number> {
  const approved = new Map(bills.filter((bill) => bill.status === "approved").map((bill) => [bill.id, bill]));
  const paid = new Map<string, number>();
  for (const payment of payments) {
    if (!approved.has(payment.bill_id))
      throw new Error("A vendor payment has no visible approved bill. Payable totals are withheld.");
    if (reversedPaymentIds.has(payment.id)) continue;
    paid.set(payment.bill_id, (paid.get(payment.bill_id) ?? 0) + cents(payment.amount, "Vendor payment"));
  }
  for (const [billId, bill] of approved) {
    if ((paid.get(billId) ?? 0) > cents(bill.amount, "Vendor bill")) {
      throw new Error("A vendor bill has payments greater than its approved amount. Payable totals are withheld.");
    }
  }
  return paid;
}
