import {
  readCompleteVendorRows,
  vendorPaidCents,
} from "../src/app/(main)/dashboard/finance/_components/finance-vendor-completeness.ts";
import assert from "node:assert/strict";
import test from "node:test";

test("vendor records beyond the former 200-bill cap are all included", async () => {
  const source = Array.from({ length: 417 }, (_, index) => ({ id: `bill-${index}` }));
  const reads = [];
  const rows = await readCompleteVendorRows(
    "Bills",
    async (from, to) => {
      reads.push(from);
      return { data: source.slice(from, to + 1), count: source.length, error: null };
    },
    (row) => row.id,
  );
  assert.deepEqual(reads, [0, 200, 400]);
  assert.equal(rows.length, source.length);
  assert.equal(rows.at(-1).id, "bill-416");
});

test("a changed, short or duplicate page withholds totals", async () => {
  const source = Array.from({ length: 201 }, (_, index) => ({ id: `bill-${index}` }));
  await assert.rejects(
    readCompleteVendorRows(
      "Bills",
      async (from, to) => ({
        data: source.slice(from, to + 1),
        count: from ? 202 : 201,
        error: null,
      }),
      (row) => row.id,
    ),
    /changed or a page was incomplete/,
  );
  await assert.rejects(
    readCompleteVendorRows(
      "Bills",
      async (from, to) => ({
        data: source.slice(from, to + 1).filter((_, index) => from === 0 || index !== 0),
        count: 201,
        error: null,
      }),
      (row) => row.id,
    ),
    /changed or a page was incomplete/,
  );
  source[200] = source[0];
  await assert.rejects(
    readCompleteVendorRows(
      "Bills",
      async (from, to) => ({
        data: source.slice(from, to + 1),
        count: 201,
        error: null,
      }),
      (row) => row.id,
    ),
    /duplicate or missing/,
  );
});

test("payables exclude reversed payments and reject overpayment", () => {
  const bills = [{ id: "bill-1", status: "approved", amount: 100 }];
  const payments = [
    { id: "paid-1", bill_id: "bill-1", amount: 40 },
    { id: "paid-2", bill_id: "bill-1", amount: 50 },
  ];
  assert.equal(vendorPaidCents(bills, payments, new Set(["paid-2"])).get("bill-1"), 4000);
  payments.push({ id: "paid-3", bill_id: "bill-1", amount: 20 });
  assert.throws(() => vendorPaidCents(bills, payments, new Set()), /greater than its approved amount/);
});
