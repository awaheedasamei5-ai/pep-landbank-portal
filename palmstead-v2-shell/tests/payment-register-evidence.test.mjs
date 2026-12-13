import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const resolve = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "../../../data/mappers" && context.parentURL?.endsWith("/readPaymentEvidence.ts")) {
      const mock = "export const mapLeadRow = row => row; export const mapPaymentRow = row => row;";
      return { url: `data:text/javascript,${encodeURIComponent(mock)}`, shortCircuit: true };
    }
    try { return next(specifier, context); } catch (error) {
      if (error.code === "ERR_MODULE_NOT_FOUND" && specifier.startsWith(".") && context.parentURL?.endsWith(".ts")) {
        return next(specifier + ".ts", context);
      }
      throw error;
    }
  },
});
test.after(() => resolve.deregister());

const { approvedEntriesByLead, comparePaidBalance } = await import("../src/webnext/features/payments/lib/paymentBalanceEvidence.ts");
const { readPaymentsForVisibleLeads, readDataCheckFinancialInputs } = await import("../src/webnext/features/payments/lib/readPaymentEvidence.ts");
const { paymentLedgerRange, verifyPaymentLedgerPage } = await import("../src/app/(main)/dashboard/finance/_components/payment-ledger-page.ts");

test("pesewas and offsetting lead differences remain visible", () => {
  const grouped = approvedEntriesByLead([
    { leadId: "a", amount: 0.1, status: "approved" }, { leadId: "a", amount: 0.2 },
    { leadId: "b", amount: 1, status: "approved" }, { leadId: "b", amount: 99, status: "voided" },
    { leadId: "b", amount: 88, status: "pending" }, { leadId: "b", amount: 75, status: "declined" },
    { leadId: "b", amount: 66, status: "needs_correction" },
  ]);
  assert.deepEqual(comparePaidBalance(0.31, grouped.get("a")), { approvedTotal: 0.3, difference: 0.01 });
  assert.deepEqual(comparePaidBalance(0.99, grouped.get("b")), { approvedTotal: 1, difference: -0.01 });
  assert.equal(comparePaidBalance(0.3, grouped.get("a")).difference, 0);
  assert.equal(comparePaidBalance(10, [{ amount: NaN }]), null);
  assert.equal(comparePaidBalance(Infinity, []), null);
});

test("the Finance ledger can verify an older row beyond the previous cap", () => {
  assert.deepEqual(paymentLedgerRange(6), { from: 300, to: 349 });
  assert.equal(verifyPaymentLedgerPage([{ id: "301" }], 301, 6), 301);
  assert.equal(verifyPaymentLedgerPage([], 0, 0), 0);
  assert.throws(() => verifyPaymentLedgerPage([], 301, 6), /could not be verified/);
  assert.throws(() => verifyPaymentLedgerPage([{ id: "x" }, { id: "x" }], 2, 0), /could not be verified/);
  assert.throws(() => verifyPaymentLedgerPage([], null, 0), /could not be verified/);
});

function transport({ denied = false, alter } = {}) {
  const requests = [];
  const datasets = {
    leads: [
      { id: "a", agent_key: "current", deleted_at: null },
      { id: "b", agent_key: "other", deleted_at: null },
      { id: "c", agent_key: "current", deleted_at: "2026-01-01" },
    ],
    payments: [
      ...Array.from({ length: 301 }, (_, i) => ({ id: `a-${String(i).padStart(4, "0")}`, lead_id: "a", agent_key: "former" })),
      { id: "b-0000", lead_id: "b", agent_key: "other" },
    ],
  };
  const client = {
    async rpc(name, args) {
      assert.equal(name, "has_permission");
      assert.equal(args.p_key, "payments.view_all");
      return { data: !denied };
    },
    from(table) {
      let rows = datasets[table];
      let offset;
      let ids;
      return {
        select(_columns, options) { assert.equal(options.count, "exact"); return this; },
        eq(field, value) { rows = rows.filter(row => row[field] === value); return this; },
        is(field, value) { rows = rows.filter(row => row[field] === value); return this; },
        in(field, values) { ids = values; rows = rows.filter(row => values.includes(row[field])); return this; },
        order(field) { assert.equal(field, "id"); return this; },
        range(from, to) {
          assert.equal(to - from + 1, 250);
          offset = from;
          return this;
        },
        abortSignal(signal) {
          signal.throwIfAborted();
          requests.push({ table, ids, offset });
          const result = { data: rows.slice(offset, offset + 75), count: rows.length };
          return Promise.resolve(alter?.({ ...result, offset, table }) ?? result);
        },
      };
    },
  };
  return { client, requests };
}

test("Data Check retrieves capped payment pages for current leads and retains older ownership evidence", async () => {
  const { client, requests } = transport();
  const { leads, payments } = await readDataCheckFinancialInputs(client, "current", new AbortController().signal);
  assert.deepEqual(leads.map(row => row.id), ["a"]);
  assert.equal(payments.length, 301);
  assert.ok(payments.every(row => row.agent_key === "former"));
  assert.deepEqual(requests.filter(row => row.table === "payments").map(row => row.offset), [0, 75, 150, 225, 300]);
  assert.ok(requests.filter(row => row.table === "payments").every(row => row.ids.join() === "a"));
});

test("company scan checks the permission before requesting rows", async () => {
  const onlyOwn = transport({ denied: true });
  await assert.rejects(readDataCheckFinancialInputs(onlyOwn.client, null, new AbortController().signal), /access could not be verified/);
  assert.deepEqual(onlyOwn.requests, []);
  const company = transport();
  const result = await readDataCheckFinancialInputs(company.client, null, new AbortController().signal);
  assert.deepEqual(result.leads.map(row => row.id), ["a", "b"]);
  assert.equal(result.payments.length, 302);
});

test("a failed or contradictory payment page never yields partial evidence", async () => {
  for (const alter of [
    ({ data, count, offset }) => ({ data, count: count + Number(offset !== 0) }),
    ({ data, count, offset }) => ({ data: offset ? [{ id: "a-0000", lead_id: "a" }] : data, count }),
    ({ data, count }) => ({ data: [{ ...data[0], lead_id: "foreign" }], count }),
    ({ data, count, offset }) => offset ? { data: null, count, error: "synthetic outage" } : { data, count },
  ]) {
    const { client } = transport({ alter });
    await assert.rejects(readPaymentsForVisibleLeads(client, ["a"], new AbortController().signal), /could not/);
  }
  const controller = new AbortController();
  controller.abort();
  const aborted = transport();
  await assert.rejects(readPaymentsForVisibleLeads(aborted.client, ["a"], controller.signal), { name: "AbortError" });
  assert.deepEqual(aborted.requests, []);
});
