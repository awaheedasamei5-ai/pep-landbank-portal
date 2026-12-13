import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync } from "node:fs";

import { buildBankReconciliationPdf } from "../src/app/(main)/dashboard/finance/_components/bank-reconciliation-pdf.ts";

test("bank reconciliation PDF retains a long complete register across pages", () => {
  const stamp = "2026-12-01T12:00:00Z";
  const lines = Array.from({ length: 45 }, (_, index) => ({
    id: `line-${index}`, row_number: index + 1, date: "2026-11-15",
    description: `${"Client remittance narration and bank channel detail ".repeat(4)} ${index + 1}`,
    reference: `BANK-REFERENCE-${index + 1}`, amount: 100, matched_at: stamp,
    matched_by: "Finance reviewer", book_line_id: `book-${index}`,
    book_reference: `BOOK-REFERENCE-${index + 1}`, book_date: "2026-11-15", reversed: false,
  }));
  lines[0].book_line_id = null;
  lines[0].book_lines = [
    { id: "group-40", date: "2026-11-15", reference: "BOOK-GROUP-40", amount: 40, reversed: false },
    { id: "group-60", date: "2026-11-15", reference: "BOOK-GROUP-60", amount: 60, reversed: false },
  ];
  const report = {
    statement: { id: "statement-qa", period_start: "2026-11-01", period_end: "2026-11-30",
      opening_balance: 500, closing_balance: 5000, source_name: "November bank statement.csv",
      source_sha256: "a".repeat(64), imported_at: stamp, imported_by: "actor-1", importer: "Finance reviewer" },
    vault: { id: "vault-qa", code: "QA-BANK", name: "QA Bank Vault", currency: "GHS", account_last4: "1234" },
    metrics: { row_count: 45, unresolved_count: 0, invalid_match_count: 0, statement_movement: 4500,
      book_closing: 5150, uncleared_count: 1, uncleared_net: 150, adjusted_book: 5000,
      difference: 0, source_exists: true, arithmetic_valid: true },
    closed: true, snapshot_current: true,
    lines,
    uncleared: [{ id: "uncleared-1", date: "2026-11-30", reference: "OUTSTANDING-150",
      kind: "bank_to_cash", amount: 150 }],
    match_events: lines.map((line) => ({ row_number: line.row_number, action: "matched",
      actor: "Finance reviewer", at: stamp, reason: null,
      book_reference: line.book_reference, book_line_id: line.book_line_id })),
    close_events: [{ action: "closed", actor: "Management reviewer", at: stamp,
      reason: "Reviewed independent statement and vault ledger.",
      bank_closing: 5000, book_closing: 5150, uncleared_net: 150, difference: 0 }],
  };
  const pdf = buildBankReconciliationPdf(report);
  assert.ok(pdf.getNumberOfPages() >= 4, "long rows and audit history must paginate");
  const bytes = Buffer.from(pdf.output("arraybuffer"));
  if (process.env.PALMSTEAD_PDF_PREVIEW_PATH) writeFileSync(process.env.PALMSTEAD_PDF_PREVIEW_PATH, bytes);
  assert.ok(bytes.length > 15_000, "all tables should be present");
  const raw = bytes.toString("latin1");
  assert.match(raw, /Bank reconciliation/);
  assert.match(raw, /BANK-REFERENCE-45/);
  assert.match(raw, /BOOK-GROUP-40/);
  assert.match(raw, /BOOK-GROUP-60/);
  assert.match(raw, /OUTSTANDING-150/);
  assert.match(raw, /Reviewed independent statement and vault ledger/);
  assert.match(raw, /\d+ \/ \d+/, "footer must number pages");
});


