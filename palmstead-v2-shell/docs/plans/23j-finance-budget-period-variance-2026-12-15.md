# Period budget variance and spend coverage

## Decision

The current Budgets page contains annual approved plan, approved request commitments, and reviewed staff-request receipts. It must not label the difference between annual plan and this partial receipt stream as a company-wide variance. There are no live departments or budgets yet. This phase establishes an explicit monthly plan and a reconciled expense classification before showing a variance chart.

## Source of truth

Keep `finance_budgets` as the versioned annual approval record. Add twelve numeric monthly allocations to a draft revision, constrained to sum exactly to its annual amount in pesewas. The draft editor previews monthly and cumulative totals. A new revision may copy the prior distribution, but must be independently approved by a different Finance Head. Once active, freeze its distribution; a later change creates another revision. Preserve prior versions and their approval actors. No automatic 1/12 split is silently assumed for seasonal spending.

Build an authenticated, server-scoped aggregate keyed by budget ID and calendar month. Return monthly plan, approved open commitment, and actual expense by source with coverage labels. Request commitments use `needed_by`; reviewed staff receipts use `expense_date`. Reconcile that receipt total to `staff_request_expense` journal source IDs before calling it actual. Vendor bill approval is an obligation, and a vendor payment is settlement of that obligation; include a vendor expense only once after its accounting classification, with department/category captured on the bill and immutable posting link. Exclude transport, payroll and unclassified legacy expense until those flows have matching accounting dimensions and journal links.

Define remaining authorization against the approved plan and outstanding commitments. Show period variance only for sources with proven completeness and a visible coverage note. Never subtract a settled receipt twice from uncommitted plan. If any aggregate is incomplete or capped, hide its figure and export rather than displaying zero.

## Screen and PDF

Give Management and authorized department heads year, department, category, month/quarter/year, and monthly/cumulative controls. Show a compact plan-versus-actual chart, a numeric table with source split and an exceptions panel for unclassified postings. Chart segments drill to a scoped register. Staff outside approval roles see only the request context allowed by current policy. The PDF carries the same filters, figures, coverage, definitions, variance sign convention, source totals and approval/revision history; it must not claim to be a complete P&L.

## Sequence and release gates

1. Add versioned monthly distribution and exact-sum constraints, plus rollback-only role and revision tests.
2. Link request-retirement expense to its journal posting and verify every included source ID and amount. Add vendor classification only through a separate reviewed bill/posting path.
3. Implement scoped monthly aggregate, complete-count checks, chart/table, drill-through and PDF. Test empty, sparse, over-plan, year-boundary and superseded-revision cases.
4. Verify local type/build and PDF pages, exact Vercel preview as Management and Staff, then merge only to `rebuild` and check its production alias. Do not edit V1 `main`, invent vault balances, or create live expense fixtures.

Reference: [ERPNext Budget Variance Report](https://docs.frappe.io/erpnext/budget-variance-report) compares an approved period distribution with submitted expense entries of matching dimensions, and supports monthly and cumulative review.

