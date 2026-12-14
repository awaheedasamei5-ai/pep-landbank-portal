# Finance overview pending approvals — 13 December 2026

## Finding

The overview labels its fourth figure "Pending approvals" but counts only payments and direct expenses dated in the current month. Request receipts awaiting Finance review are absent. An unresolved payment or expense from a prior month also disappears from this figure even though it remains pending.

## Scope and rules

- Read all-period pending counts from payments and direct expenses, with the existing staff agent scope. Do not use the six-month trend window for the queue count.
- Read pending request receipt submissions, join their advance and source request, and count only requests raised by the signed-in staff on the Staff overview. Management sees the visible company queue.
- Require exact provider counts and every source link. Hide the overview if the queue cannot be verified rather than display an understated figure.
- Keep a pending submission out of recognized spending. Only its accepted retirement is an expense.
- Call the Staff figure "Awaiting decisions" because the Staff member does not approve the receipt.

## Verification and release

Run focused count, ownership, completeness and existing spending tests. Check Management and Staff overviews in the exact V2 preview and verify mobile containment. Publish to `rebuild` only after release checks; confirm a READY Vercel deployment and production alias. V1 `main` and V1 data are out of scope. No financial records or SMS are changed by this slice.
