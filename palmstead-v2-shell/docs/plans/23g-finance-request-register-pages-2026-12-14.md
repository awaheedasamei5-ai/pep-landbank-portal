# Accounting request register pagination — 14 December 2026

## Finding

The request register reads the newest 200 records and shows them as the whole register. Older commitments and receipt histories will silently disappear from this screen when that limit is reached. The Accounting plan requires a searchable, paginated register with no hidden truncation.

## This slice

- Replace the 200-row cap with ordered pages of 25 records and an exact RLS-scoped total. Sort by creation time and ID to keep ties stable.
- Show the current page and available total, with Previous and Next controls. Clear the selected detail when changing pages so the right panel never appears to belong to another row.
- Fail closed if the provider cannot verify the total or a requested nonempty page is returned empty.
- Keep request actions, settlement review, Staff ownership and Finance role checks unchanged. Do not create, change or reset any financial record while testing.

## Verification

Test page completeness and navigation bounds, run the V2 cloud build, open the exact preview as Management and Staff, and inspect the register at a narrow viewport. Merge only to `rebuild`, then verify the production alias. V1 is untouched.

## Following work

Add server-filtered search and status/department/date facets with explicit query parameters, then a separate approval inbox that opens the exact request or receipt. This page slice removes the silent cutoff but does not claim the full reporting and inbox programme is complete.
