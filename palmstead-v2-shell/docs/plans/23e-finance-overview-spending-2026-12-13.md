# Finance overview spending reconciliation — 13 December 2026

## Finding

The Finance overview's spending KPI, chart, and category breakdown read only approved rows from `expenses`. The request settlement workflow records accepted receipts in `finance_request_retirements`; these are absent from those totals. A paid advance is not itself a recognized expense. V2 currently has one direct expense and no accepted request retirements, so the missing path must be verified with synthetic tests before a real retirement exists.

## Accounting rule

Recognized spend = approved direct expenses + accepted request retirements. Use each retirement's `expense_date` for monthly trends. Do not also add the receipt submission row or the advance payment: those document the same workflow at different stages. Distinguish retirement categories with a `Request ·` prefix. This follows [Frappe HR Employee Advance](https://docs.frappe.io/hr/employee-advance) and [Expense Claim](https://docs.frappe.io/hr/expense-claim): advances are settled by approved claims, and the claim books the expense.

## Access and completeness

Keep current direct-expense scope. Read retirement, advance, and request links through their existing row security. For Staff, also filter to requests they raised by authenticated UUID, even if their finance role can see a wider queue. Require complete provider row counts; if a retirement has no visible advance or request, hide the entire overview instead of showing an understated sum. No database mutation is needed.

## Verification

- Unit tests: approved and pending direct expenses; two accepted retirements; staff ownership; missing-link failure.
- Preview: Management and Staff overview cards, trend, and breakdown; narrow screen.
- Production: exact V2 commit READY and live alias checked after merge. No V1 changes.

## Follow-on

The legacy direct expense form can still be used to re-enter the same real-world transaction manually. The two sources have no common receipt ID, so this update cannot prove or automatically deduplicate such entries. A later reconciliation review should surface suspected duplicates rather than silently discard either audit record. Pending receipt review is a separate queue and is not part of this spending KPI.

