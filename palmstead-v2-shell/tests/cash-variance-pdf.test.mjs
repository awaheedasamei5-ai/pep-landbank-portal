import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { buildCashVariancePdf } from "../src/app/(main)/dashboard/finance/_components/cash-variance-pdf.ts";

test("cash difference report preserves a long dated investigation and balancing count", () => {
  const stamp = "2026-12-13T10:00:00Z";
  const original = {
    id: "count-original", vault_id: "vault-qa", vault_name: "Office cash", vault_code: "CASH-001",
    custodian: "Adams", counted_at: stamp, counter: "Adams",
    denominations: [{ kind: "note", denomination_pesewas: 100, quantity: 1 }],
    counted_total: 1, book_balance: 0, variance: 1,
    note: "One cedi over the book.", status: "signed", reviewed_at: stamp,
    reviewer: "Management", review_reason: "Independent review of a one cedi difference.",
    events: [],
  };
  const followup = { ...original, id: "count-followup", counted_at: "2026-12-14T10:00:00Z",
    counted_total: 0, book_balance: 0, variance: 0, denominations: [] };
  const report = {
    id: "case-qa", status: "closed", opened_at: stamp, closed_at: "2026-12-14T11:00:00Z",
    closer: "Management", resolution_reason: "The later physical count matches the book.",
    original_counter_id: "staff-qa", original, followup,
    events: Array.from({ length: 35 }, (_, i) => ({
      action: i === 0 ? "opened" : i === 34 ? "closed" : "note",
      at: stamp, actor: i % 2 ? "Adams" : "Management",
      note: `Investigation evidence reference ${i}: ${"Recorded and independently checked. ".repeat(5)}`,
    })),
  };
  const pdf = buildCashVariancePdf(report);
  const bytes = Buffer.from(pdf.output("arraybuffer"));
  if (process.env.PALMSTEAD_PDF_PREVIEW_PATH) writeFileSync(process.env.PALMSTEAD_PDF_PREVIEW_PATH, bytes);
  const raw = bytes.toString("latin1");
  assert.ok(pdf.getNumberOfPages() >= 3, "long history must paginate");
  assert.match(raw, /Cash difference investigation/);
  assert.match(raw, /count-followup/);
  assert.match(raw, /Investigation evidence reference 34/);
  assert.match(raw, /not a cash adjustment/);
});

