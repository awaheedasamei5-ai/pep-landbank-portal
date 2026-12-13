# V2 bank reconciliation: controlled close and report

## Existing boundary

The verified CSV importer stores the original private file, its server-calculated SHA-256, 1–500 normalized lines, and a bank vault link. Matching is one bank row to one posted vault row and now has append-only correction events. V2 currently has no bank vault or imported statement. Neither a client payment nor a legacy expense is automatically a vault posting. This phase must not fabricate either.

## Accounting decision

Bank and book are separate evidence. For a statement ending on a past date, report the imported opening balance, signed bank movements, bank closing balance, posted vault balance through that date, and the signed sum of vault movements still uncleared by a statement ending by that date. The adjusted book balance is book balance less uncleared net. A nonzero adjusted-book-to-bank difference is an exception; it cannot be signed off. A zero difference alone is insufficient without source, row matches, and reversal checks. [ERPNext](https://docs.frappe.io/erpnext/bank-reconciliation) and [Odoo](https://www.odoo.com/documentation/19.0/applications/finance/accounting/bank/reconciliation.html) distinguish posting from bank clearance; Palmstead follows that separation using its own vault ledger.

This first close requires every bank row to have an active valid match. Combined bank lines, bank charges, and interest that have no posted book entry remain unresolved. Finance must post a genuine missing movement through its guarded workflow before matching; closing will never post one automatically. Include every uncleared book movement in the report, even when its net equals zero.

## Controls and data

1. An append-only close event records `closed` or `reopened`, actor, server time, a Management override or reopen reason, and the signed-off bank/book/uncleared/difference snapshot. A source file name and SHA-256 remain in the statement register. The active state is the last event sequence, so reopening preserves the earlier sign-off.
2. Close is limited to active Management or Finance Head. The reviewer must differ from the importer. A Management reviewer may explicitly override self-review with a 15–500 character reason; a Finance Head cannot. A Finance Operator may import and match but cannot close. Staff and anonymous users cannot read or call the report/close routines.
3. The server locks the statement before reading its matches and inserting the close event. Match, unmatch, close, and reopen acquire this lock in the same order. Closed statements reject new matches and corrections. Only Management can reopen with a reason. A later closed statement on the same vault blocks reopening an earlier one until reviewed in reverse order.
4. Close requires a past period end, a still-linked private source object, at least one bank row, exact opening-plus-movements arithmetic, zero unmatched or reversed matches, no closed overlapping period for that vault, and zero adjusted-book difference. It retains the actual book and bank figures in the event; it does not change cash or create an accounting entry.
5. The report RPC produces a complete, single-snapshot payload including bank rows and book references, uncleared book movements, match/correction history, and close/reopen events. It includes no source file bytes or public URL. The PDF marks an open period **DRAFT — NOT SIGNED OFF**, prints the balance bridge and reviewer evidence, repeats table headers, wraps long references/reasons, and numbers every page.

## Verification and release

- Validate authorization, exact match, source missing, unresolved row, reversal, nonzero difference, self-review override, close, blocked post-close mutation, reasoned reopen, and Staff denial in rolled-back V2 SQL transactions. No QA financial rows remain.
- Check a generated PDF with synthetic report data, including a long bank narrative and several pages of rows; inspect rendered pages and exact totals. Check Management and Staff preview screens at desktop/mobile widths and live V2 after release.
- Apply only the V2 migration, then align its source filename with Supabase's recorded version. Release from a feature branch through `rebuild` after the exact preview succeeds. Never touch `main`/V1 or sign off a real company statement during QA.

## Register scale follow-up

The register had a silent 100-statement cap. It now pages 20 statements at a time and filters by bank vault. A scoped status function returns counts for only the visible IDs, so browsing older periods does not require downloading or aggregating the entire register. V2 migration `20261213063105_finance_bank_statement_paged_status.sql` is applied. A role check rejected Staff, an empty page returned no rows, and 21 requested IDs were rejected. The exact UI preview and production release remain pending the Vercel deployment quota reset.

