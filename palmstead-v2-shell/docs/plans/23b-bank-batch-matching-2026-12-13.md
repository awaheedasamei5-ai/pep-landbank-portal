# V2 bank reconciliation: one bank row to several posted book movements

## Decision and boundary

The current active match lives in one nullable `matched_vault_line_id` column. It cannot represent a combined bank deposit or payout. ERPNext's bank reconciliation guidance permits several recorded payments to explain one statement transaction, provided they explain its amount completely. Odoo documents grouping payments for a bank transaction. The existing vault ledger, not an imported CSV, remains the book of record. This feature must not post, split, reverse, or infer a payment.

References: [ERPNext bank reconciliation](https://docs.frappe.io/erpnext/bank-reconciliation), [Odoo grouped payments](https://www.odoo.com/documentation/master/applications/finance/accounting/payments/multiple.html).

## Data and authority

1. Keep the legacy one-to-one column and its current rows intact. Add an active `finance_bank_match_allocations` table containing a bank row and a distinct full book row. A legacy link and allocation set are mutually exclusive. One book row may be active in only one bank match across both mechanisms.
2. A grouped match accepts 2–20 distinct posted book rows from the statement's bank vault, with the same sign, within the current 31-day window. Their signed sum must exactly equal the bank row to the cent. Reject any reversed book journal or a journal that reverses another.
3. The grouped match runs in one transaction with the same parent-statement lock used by close and correction. It locks selected book rows in deterministic ID order, checks current use, inserts all allocations, and appends one immutable match event per book row. No partial active group is exposed.
4. Only Management or Finance Head can undo a group, with the existing correction reason requirement. The correction appends one unmatch event per allocation before deleting the active links. A signed-off statement rejects grouped matching and correction until Management reopens it with a reason.
5. Do not allow a direct table write from a signed-in user. RLS allows treasury readers only. The write path is guarded RPCs. Prevent a legacy single match from taking a book row already in a grouped match.

## Read model and UI

- Update statement status, the complete report, the uncleared-book calculation, the close blocker and PDF to use both match mechanisms. A bank row is resolved only when its legacy link is valid or all its grouped allocations are valid and sum exactly to its amount. The PDF must list every allocated book reference and amount under that bank row, not just a group label.
- In the statement row, offer the existing exact single match and a clear "Match several" action. Show eligible posted book rows with date, signed amount and reference; a running selected total and remaining amount; no automatic combination search. Confirm only on an exact total. Keep mobile and keyboard use workable.
- Match history includes each movement and correction actor/time. The sign-off PDF remains draft until all rows are resolved and the adjusted book difference is zero. A bank fee or interest with no posted book entry stays unresolved rather than creating a ledger entry.

## Test and release gate

Use rollback-only V2 fixtures: two matching book rows, wrong total, opposite sign, another vault, duplicate book use, reversal, Staff denial, closed-statement lock, correction/rematch, and unchanged vault balance. Include a mixed legacy/grouped statement in the report/PDF test. Run the clean cloud build, check Management and Staff preview, then release through V2 `rebuild` and check its exact production deployment. Never touch V1/main or use a real financial row as QA.

