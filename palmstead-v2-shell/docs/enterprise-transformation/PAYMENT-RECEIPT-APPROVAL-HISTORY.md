# PAL-FIN-003 · Receipt history at approval

11 December 2026

## Change

Finance downloads, Receipt A copies, staff downloads, shared PDFs and client dossier receipt appendices use the saved approval balance and the matching history. Receipt rendering no longer joins an older balance to the current payment list. The payment table shows entries captured at approval in a stable order, including separate approvals on the same date. Later entries, backdated approvals, voids and replacements do not rewrite those snapshots.

The additive migration captures current approved payment rows during the approval transaction. It stores a history only when the rows reconcile to the recorded paid amount. The read policy requires access to the approved receipt and every captured payment. Pre-migration receipts keep any verified balance and explain when the original history is unavailable. Legacy balances that were never verified are identified as unavailable. No historical rows or archived PDFs are rewritten. A new share upload cannot overwrite an existing object.

The automated SMS renderer already prints the saved balance without a payment-history table. Its existing payment-only receipt format was outside this change.

## Isolated verification

- PostgreSQL fixture tests cover same-time approvals, later backdated payments, later voids, pre-migration receipts, unreconciled history and payment visibility through a fixture RLS policy.
- The earlier Finance approval and allocation correction scenario was replayed in disposable PostgreSQL 17 using the catalog-derived routines. The original GHS 299.99 approval retained its GHS 700.01 balance and one history row after a later approval, reversal and replacement. The corrected receipt showed the replacement as its second row and a GHS 700.00 balance.
- Standard and editorial PDFs were rendered and their text extracted. Tests covered available history, unavailable history with an exact balance, unavailable legacy balances and multi-page history.
- The desktop and mobile Finance browser replay verified both downloaded PDFs and the shared PDF using intercepted storage and database calls. The production-mode build and all 315 unit tests passed.
- All final changes remain local. No production records, migrations, files, messages or deployment were changed. Before release, verify the additive migration and existing payment policies on a separate hosted project and apply the migration before the app update.
