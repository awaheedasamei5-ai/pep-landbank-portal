# Receipt-backed expense in department budgets

## Decision

The Budgets screen currently distinguishes approved request commitments from cash. The next measure is reviewed request retirement: the receipt-backed amount posted to `staff_request_expense`. An advance is a cash movement and an asset until a different reviewer accepts its receipt; it is not itself an expense. The screen will show Plan, Committed, Receipt-backed expense, and Uncommitted. It will not subtract the expense again from Uncommitted, because the expense normally settles part of an already approved request.

## Source and period

For each active annual department/category plan, sum `finance_request_retirements.amount` through its advance and request. Match the request's department and normalized category. Use the retirement's `expense_date` for the budget fiscal year, even when the request was approved in an earlier year. Exclude unreviewed receipt submissions, reversed advances (which cannot be retired), vendor bills, transport, payroll, and legacy expenses because they lack a proven department/category posting here. Show the metric explicitly as **Receipt-backed expense**, not total company expenditure. Management's future variance report must reconcile this metric to the immutable journal and add separately classified vendor/transport postings before claiming complete actual spend.

## Security and completeness

A server-side aggregate returns one row per active budget only when `finance_can_review_request(department_id)` authorizes the caller. The function uses a fixed search path and grants execute only to authenticated users. It needs definer execution because the retirement table's current RLS permits treasury or the requester, while a department head is entitled to review that department's budget. The function returns only sums and budget IDs, never receipt paths or unrelated request details. The UI checks exact row counts and unique, finite, nonnegative amounts before displaying a figure or downloading a PDF. Staff with only department membership sees a dash instead of a misleading zero.

## Validation and release

Test a rollback-only fixture with two reviewed receipts in the same year, an out-of-year receipt, another category/department, and an unreviewed advance. Check Management and relevant Head of Department sums; verify unrelated Staff and anonymous callers receive no aggregate. Confirm zero fixture rows after rollback. Build the exact V2 preview and inspect Management and Staff screens and budget PDF scope. Merge only to `rebuild`, verify the exact production deployment and alias, then reload live roles. Do not edit V1 or change any cash entry.

References: ERPNext Budget and Budget Variance distinguish commitments from posted expenses; Frappe HR Employee Advance and Expense Claim distinguish advances from reviewed expense claims.

