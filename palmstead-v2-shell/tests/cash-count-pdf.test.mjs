import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCashCountPdf } from "../src/app/(main)/dashboard/finance/_components/cash-count-pdf.ts";

test("cash count sheet retains denominations, variance and audit across pages", () => {
  const stamp = "2026-12-13T09:15:00Z";
  const count = {
    id: "cash-qa-1", vault_id: "vault-qa-1", vault_name: "Office cash", vault_code: "CASH-001",
    custodian: "Adams", counted_at: stamp, counter: "Adams",
    denominations: [
      { kind: "note", denomination_pesewas: 20000, quantity: 3 },
      { kind: "note", denomination_pesewas: 100, quantity: 2 },
      { kind: "coin", denomination_pesewas: 50, quantity: 4 },
    ],
    counted_total: 604, book_balance: 605, variance: -1,
    note: "One cedi short; the physical cash was recounted twice. ".repeat(18),
    status: "signed", reviewed_at: stamp, reviewer: "Management",
    review_reason: "Independent review confirms the documented difference.",
    events: [
      { action: "submitted", actor: "Adams", at: stamp, reason: "Physical count submitted." },
      { action: "signed", actor: "Management", at: stamp, reason: "Independent review confirms the documented difference." },
    ],
  };
  const pdf = buildCashCountPdf(count);
  const raw = Buffer.from(pdf.output("arraybuffer")).toString("latin1");
  assert.ok(pdf.getNumberOfPages() >= 2);
  assert.match(raw, /Physical cash count/);
  assert.match(raw, /Banknote/);
  assert.match(raw, /Coin/);
  assert.match(raw, /One cedi short/);
  assert.match(raw, /Independent review confirms/);
  assert.match(raw, /Evidence only/);
});

