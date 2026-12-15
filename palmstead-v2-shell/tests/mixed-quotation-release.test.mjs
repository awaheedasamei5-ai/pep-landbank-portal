import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { reconcileMixedQuote } from "../src/webnext/features/quotation/lib/mixedQuotation.ts";
import {
  prepareMixedQuoteOriginal,
  verifyMixedQuoteOriginal,
} from "../src/webnext/features/quotation/lib/mixedQuoteOriginal.ts";
import { assertNewQuotationReconciles } from "../src/webnext/features/quotation/lib/quotationExportCheck.ts";
import { visitDestinationLabel, visitEstateName } from "../src/webnext/shared/lib/estates.ts";

const resolution = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith("/mixedQuoteSnapshot.ts") && specifier === "./mixedQuotation") {
      return next("./mixedQuotation.ts", context);
    }
    return next(specifier, context);
  },
});
const { decodeMixedSnapshot, makeMixedSnapshot } = await import(
  "../src/webnext/features/quotation/lib/mixedQuoteSnapshot.ts"
).finally(() => resolution.deregister());

const lines = [
  { label: "Standard", quantity: "2", unitPrice: "100.00", discountPerPlot: "1.25" },
  { label: "Corner", quantity: "1", unitPrice: "125.01", discountPerPlot: "" },
];
const equal = { mode: "equal", months: 3, deposit: "100.00", financeCharge: "10.00", amounts: [] };
const client = { name: "Synthetic Client", contact: " 0240000000 ", email: "", address: "" };

test("cash quote applies each discount to the quantity on its own plot line", () => {
  const quote = reconcileMixedQuote(lines, { mode: "cash" });
  assert.deepEqual(quote.lines.map((line) => line.net), [19750n, 12501n]);
  assert.equal(quote.gross, 32501n);
  assert.equal(quote.discount, 250n);
  assert.equal(quote.grandTotal, 32251n);
  assert.deepEqual(quote.installments, []);
});

test("equal installments allocate the extra pesewa and close at zero", () => {
  const quote = reconcileMixedQuote(lines, equal);
  assert.equal(quote.grandTotal, 33251n);
  assert.deepEqual(quote.installments, [
    { month: 1, amount: 7751n, remaining: 15500n },
    { month: 2, amount: 7750n, remaining: 7750n },
    { month: 3, amount: 7750n, remaining: 0n },
  ]);
});

test("percentage deposits use the selected interest basis and round to a pesewa", () => {
  const payment = { ...equal, percentDeposit: { percent: "50", includeInterest: false } };
  assert.equal(reconcileMixedQuote(lines, payment).deposit, 16126n);
  assert.equal(reconcileMixedQuote(lines, {
    ...payment,
    percentDeposit: { ...payment.percentDeposit, includeInterest: true },
  }).deposit, 16626n);
});

test("manual installments accept a deferred month and reject an unbalanced schedule", () => {
  const manual = { ...equal, mode: "manual", amounts: ["0", "100.00", "132.51"] };
  assert.equal(reconcileMixedQuote(lines, manual).installments.at(-1).remaining, 0n);
  assert.throws(() => reconcileMixedQuote(lines, { ...manual, amounts: ["0", "100.00", "132.50"] }), /short/);
  assert.throws(() => reconcileMixedQuote(lines, { ...manual, amounts: ["0", "100.00", "132.52"] }), /over/);
});

test("saving and reopening a Nova quote preserves every amount and the estate", () => {
  const quote = reconcileMixedQuote(lines, equal);
  const saved = makeMixedSnapshot(quote, client, "nova-royal");
  const reopened = decodeMixedSnapshot(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(reopened.quote, quote);
  assert.equal(reopened.estate, "nova-royal");
  assert.equal(reopened.client.contact, "0240000000");
  assert.throws(() => decodeMixedSnapshot({ ...saved, installments_minor: ["1", "2", "3"] }), /short/);
});

test("saved original PDF bytes reopen and the integrity check rejects mismatched bytes", async () => {
  const fixture = new TextEncoder().encode("%PDF-1.7\nSynthetic quotation\n%%EOF").buffer;
  const { hex, sha256 } = await prepareMixedQuoteOriginal(fixture);
  assert.deepEqual(await verifyMixedQuoteOriginal(hex, sha256), fixture);
  const other = await prepareMixedQuoteOriginal(
    new TextEncoder().encode("%PDF-1.7\nAnother synthetic quotation\n%%EOF").buffer,
  );
  await assert.rejects(verifyMixedQuoteOriginal(other.hex, sha256), /did not pass verification/);
});

test("new exports require balanced totals and an accurate closing balance", () => {
  const totals = {
    listTotal: 105, discountTotal: 5, net: 100, interestTotal: 5,
    grand: 105, deposit: 55, balance: 50, planMonths: 1,
    schedule: [{ month: 1, opening: 50, payment: 50, closing: 0 }],
  };
  assert.doesNotThrow(() => assertNewQuotationReconciles(totals));
  assert.throws(() => assertNewQuotationReconciles({
    ...totals,
    schedule: [{ ...totals.schedule[0], closing: 0.01 }],
  }), /does not balance/);
});

test("Site Visits recognize the existing destination and Nova estate name", () => {
  assert.equal(visitEstateName("Royal Palm Enclave, Tsopoli"), "Royal Palm Enclave");
  assert.equal(visitEstateName(" nova royal enclave "), "Nova Royal Enclave");
  assert.equal(visitEstateName("Nova Royale Enclave"), "Nova Royal Enclave");
  assert.equal(visitDestinationLabel(" nova royal enclave "), "Nova Royale Enclave");
  assert.equal(visitDestinationLabel("Royal Palm Enclave, Tsopoli"), "Royal Palm Enclave, Tsopoli");
  assert.equal(visitEstateName("Unlisted destination"), undefined);
});
