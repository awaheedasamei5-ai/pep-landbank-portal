# Site Visit historical cost reconciliation — 4 December 2026

## Verified V2 facts

- Four `weekly_visit_forms` records have a `week_start` but no `visit_date`. Two are `Finalized` from the legacy workflow with no `actual_submitted_at`; two remain `Open` with no entered amounts.
- Each of the four weeks contains bookings on multiple distinct dates. A weekly form therefore cannot be assigned to any one booking day by inference.
- The two finalized forms have estimates of GHS 1,500 and GHS 100, but no submitted actual cost. None of the four forms has a linked Finance expense or client cost attribution. These estimates are not evidence of payment or approved client acquisition cost.
- One dated open form has a positive estimate but no active booking. The current approval guard requires an active booking, so the review queue must label it as an exception rather than inviting approval.
- An August 18 Experience day report is a draft with no linked weekly form or completed day review. It does not resolve the missing actual costs for any weekly form.

## Implemented review behavior

The Management cost review page lists all four undated forms separately, including their week, status, estimate, short reference, booked days, booking counts, and whether a dated authorization exists for each day. Dated forms with amounts but no active booking are marked as exceptions. None of this changes historical database rows or allocates spending. Staff cannot open the Management queue.

## Reconciliation rules for the next phase

1. Gather receipts, payment records, day reports, attendance, and the original approval record for each affected week. Keep the legacy weekly form immutable as historical evidence.
2. Decide actual spending for each visit date from that evidence. Where one receipt covers multiple dates, record an explicit split with the source document and the person who approved it. Never divide the weekly estimate evenly as a substitute for evidence.
3. Record each confirmed day in its own dated authorization. Resolve attendance before actual submission and require Management approval of actuals. Preserve a clear link back to the legacy weekly reference and a reconciliation note.
4. If evidence is insufficient, mark the week unresolved. Reports should show an unknown actual cost, not GHS 0, and exclude it from approved client-cost and cash-paid totals.
5. Apply any historical data repair through a reviewed V2-only migration or audited Management workflow. Verify resulting Finance obligations and visit-level allocations in a rollback transaction before committing. Do not edit V1 or update the four legacy rows in place.
