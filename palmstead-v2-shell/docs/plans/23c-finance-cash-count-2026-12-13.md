# V2 Accounting: physical cash count and independent review

## Why this layer exists

The vault ledger records posted cash movements, but no one can record what was actually found in a cash vault. A book balance cannot stand in for physical cash. This slice records a denomination count, freezes the book balance observed at that moment, calculates the difference, and requires independent review. It does not post an adjustment, approve an expense, or prove that earlier legacy payments are in the vault.

The Bank of Ghana's current banknote series is GHS 1, 2, 5, 10, 20, 50, 100 and 200; its current coins include 1, 5, 10, 20 and 50 pesewas, and GHS 1 and 2. The form distinguishes notes and coins with those values, so two denominations with the same face amount can be counted separately. Odoo's cash-control workflow uses coin/bill quantities to calculate a counted total and shows the difference from expected cash. Sources: [Bank of Ghana notes](https://www.bog.gov.gh/two-cedis/), [Bank of Ghana coins](https://www.bog.gov.gh/wp-content/uploads/2026/07/Notice-No.23-BOG-SEC-GOV-2026-REJECTION-OF-GHANA-CEDI-COINS.pdf), [Odoo cash workflow](https://www.odoo.com/documentation/19.0/applications/sales/point_of_sale/use.html).

## Truth and authority

1. Only an active cash vault can be counted. The assigned custodian, an active Management user, or an assigned Finance Head may submit a count. Ordinary Staff cannot count another custodian's vault. All treasury readers can inspect counts, but only Management or Finance Head may sign or void an unreviewed count, and they cannot sign their own count.
2. The server captures the count time in UTC, the quantity for each note or coin, and the vault book balance in the same locked transaction. It computes each line and the total in integer pesewas, using an allowlisted denomination table. The client preview is advisory. Zero cash is a valid deliberate count. A nonzero variance requires a written explanation from the counter.
3. Submission creates immutable count evidence and an append-only event. At most one submitted count per cash vault remains open. A reviewer signs only when the current vault book balance still equals the captured snapshot; if book activity occurred, void and recount. Signing a variance requires a specific reviewer note. A signed count remains signed even if later vault postings occur; the report clearly labels its time and book snapshot.
4. Errors are corrected by voiding an unsigned count with a reason and submitting a new count. A signed count is never edited or deleted; a new count and, if warranted, a separately authorized vault adjustment are required. The count itself never changes the vault balance. No automatic adjustment or silent shortfall clearing.
5. RLS grants only treasury readers access to counts/events; direct authenticated writes are revoked. SECURITY DEFINER RPCs use active profile and effective Finance roles, fixed search paths, exact grants and row locks. Staff, inactive profiles and anonymous calls are denied at the database boundary.

## Product shape

- A dedicated **Cash counts** layer sits beside Bank reconciliation under Company spending. The page begins with a compact cash-vault position, open count/variance indicators, then a filterable register. It does not add another giant form to the vault register.
- Selecting a cash vault opens a focused count sheet. It lists note and coin denominations, quantity inputs, row subtotals, a counted total, the latest book position and difference. The user supplies a note and confirms submission. The register has date/vault/status filters and local pagination.
- A count detail shows who counted, when, denomination evidence, captured book, counted cash, variance, full decision history and sign/void action only for an eligible independent reviewer. PDF is a count sheet with company identity, vault/custodian, timestamp, signed status, denomination register, totals, variance, notes and audit trail. Every export is based on server-read data; no bank account number is shown.
- At narrow widths denomination rows stack or use a compact two-column grid without horizontal page overflow. Dark theme uses semantic colors. All states have an explicit Back path to Accounting.

## Verification and rollout

Use rollback-only V2 fixtures with a cash vault, opening and transfer journal. Check accepted counts, wrong denomination/quantity, concurrent open count, custodian scope, Staff and anonymous denial, self-review denial, stale-book sign-off denial, variance note, void/recount, immutability and unchanged ledger. Test the PDF with mixed notes/coins and long notes. Inspect Management and Staff preview including 320px layout, then merge to V2 `rebuild`, wait for the exact READY deployment and hard-refresh production. No real cash counts or journal postings are QA material.

## Later phases

Cash adjustment requires a separate approved, balanced journal and evidence. Legacy cash and expense cutover remains a separate reconciliation exercise. Neither is implied by this count sheet.

