# Complete department budget commitments

## Finding and scope

The Budgets screen currently reads every approved request through one Data API call and sums it in the browser. Supabase can cap a response without an error, so a busy register could understate commitments and overstate remaining plan. The same screen can silently truncate the budgets, departments and role lists. V2 currently has zero budgets, departments and requests; this is a prospective correctness repair, not a reconstruction of current money.

This slice moves approved-request summation to PostgreSQL and checks the exact authorized count for the remaining lists. A capped list shows an explicit error and hides figures rather than displaying a partial plan. The existing annual budget and approval workflow, role definitions, and PDF remain intact. This is not a new actual-spend or cash calculation.

## Calculation and access

`finance_budget_commitments()` returns one numeric sum for each active budget the caller may review. It joins requests by department, approved status, needed-by fiscal year, and normalized category. A request remains a commitment even after its advance is retired; it is not also counted as a cash movement here. The function uses invoker privileges, so existing request/budget RLS still applies. `finance_can_review_request` restricts aggregate rows to Management, Finance heads and the relevant department head. A staff member who can see an active plan through department membership receives no company commitment figure. The Data API grants execute only to authenticated users; anonymous/public execute is revoked.

The browser verifies the exact row count for budgets, departments, role assignments and aggregate rows before rendering any totals. It validates aggregate amounts and duplicate IDs, then shows a figure only when that budget has an authorized aggregate row. Missing or truncated data produces an error; it never becomes a zero commitment. An index on approved requests supports the department/date/category join as volume grows.

## Validation and release

1. Run focused completeness tests and the app type/build checks.
2. Apply the migration only to V2 `sbydzrlzqxcdbudjaube`. Check database role grants and rollback-only Management/Staff fixtures, including an approved request and a department-member boundary.
3. Check the exact preview as Management and Staff, including the empty state and PDF scope. No real budget or payment fixture remains after tests.
4. Merge only to `rebuild`, verify the exact Vercel deployment and the production alias, then reload live roles.

This bounded repair still leaves monthly distribution, actual-versus-plan, vendor obligations and reconciliation for the governing Accounting plan.

Sources: [ERPNext Budget](https://docs.frappe.io/erpnext/budget) separates commitment from actual expense; [ERPNext Budget Variance](https://docs.frappe.io/erpnext/budget-variance-report) requires matching dimensions and complete posted data; [Supabase RLS guidance](https://supabase.com/docs/guides/database/postgres/row-level-security) explains the invoker/definer boundary.

