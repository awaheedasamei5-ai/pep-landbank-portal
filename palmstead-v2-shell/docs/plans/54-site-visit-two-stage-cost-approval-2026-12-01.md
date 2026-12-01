# Site Visit estimate and actual approval repair — 1 December 2026

## Why this is the next release

Authorization currently has a single `Open` → `Finalized` state for both the estimate entered before a visit and the actual spending entered afterward. The UI locks every cost field when finalized. Finalizing an estimate before the visit therefore prevents later actual expense entry. The current direct table update policy permits any authenticated staff member to update an authorization form, including its approval fields; the visible Management-only button is not a database boundary.

A read-only V2 audit on 1 December found 77 Open forms and two Finalized forms. Both Finalized forms have zero recorded actual expense. Do not silently convert either historical form to an approved zero-cost visit. Review them individually with Management; preserve their existing PDF and timestamps.

The existing `sva_actual_costs_to_expenses` trigger creates an approved cash expense when a form first becomes Finalized with a positive actual amount. The separate `weekly_visit_actual_cost_attribution` trigger distributes approved actuals to attending visits and linked leads. Both side effects must be reviewed before changing any approval transition. In particular, approval of a cost is not proof that cash has been paid from a vault.

## Required business states

1. **Estimate draft:** authorized staff record the expected categories and site manager. The amount is clearly provisional.
2. **Estimate approved:** Management reviews the pre-visit estimate, signs it with a server timestamp and identity, and may return it for revision with an audited reason. This does not create an expense or client cost allocation.
3. **Actual draft:** on or after the visit date, staff record every category with receipt evidence and either a positive total or an explicit zero-cost attestation with reason. An estimate remains visible for variance comparison.
4. **Actual submitted:** the site manager attests to the actual and submits it for Management review. Attendance must be confirmed or explicitly unresolved before cost approval; no booking may silently receive a cost while its outcome is unknown.
5. **Actual approved:** Management approves the actual with their own identity, timestamp, decision note and immutable version. Only this state may drive per-attendee cost attribution. Revisions require an audited reversal and a new version, not a direct edit of the approved row.

## Data and authorization design

- Add explicit estimate-approval, actual-submission and actual-approval fields; keep the old `status` compatible during rollout. Record `approved_by` from the authenticated identity on the server, not from a browser string.
- Replace broad direct approval-field writes with narrowly scoped database functions. Keep company-wide read access and appropriate staff editing of draft fields. Apply both `USING` and `WITH CHECK` to update policies; the browser's hidden buttons do not enforce permissions.
- Lock identity/date fields and approved versions. Make each action idempotent and prevent stale edits using an expected version or `updated_at` check.
- Preserve existing Finalized rows as legacy decisions. Expose a Management review queue for the two zero-actual rows; do not automatically reopen or repost them.
- Keep approved site-visit servicing cost separate from full client acquisition cost and from bank/cash vault settlement.
- Review the automatic Finance expense trigger. A verified actual cost can create an expense obligation, but must not claim a cash payment without a verified vault movement.

## Interface and report changes

- Authorization Costs view: separate Estimate and Actual panels with status, approver, submitted-by, variance by category and total, evidence, and clear next action.
- Experience day report: show estimate, submitted actual, approved actual and per-attendee allocation as different states. A missing approval displays “Not approved,” not GHS 0.
- PDF: show the approval chain, recorded vs approved figures, variance, exceptions, and the precise attribution basis. Historical forms need a visible “legacy approval / actual unconfirmed” note when applicable.
- Performance and pipeline reports use only approved allocations, with an explicit count of visits awaiting cost review.

## Release order and tests

1. Review live schema, policies, triggers, and historical forms; add rollback-only tests for Staff approval denial, Management approval, stale write, zero-cost attestation, duplicate click, post-approval edit denial and expense/allocation side effects.
2. Apply the guarded V2 migration and verify it directly with read-only checks and transaction rollbacks. Never touch V1.
3. Update source types, data adapter, hooks, Authorization/Experience screens and PDFs. Check Management and Staff on preview at mobile and desktop widths without sending a real SMS or changing a business record.
4. Merge to V2 `rebuild` only after the preview tests pass; verify the exact READY deployment and production alias. Review legacy zero-actual forms as a separate, explicitly audited correction.

References: [Supabase RLS guidance](https://supabase.com/docs/guides/database/postgres/row-level-security), [Postgres trigger documentation](https://www.postgresql.org/docs/current/triggers.html), and the existing [Site Visit Experience plan](53-site-visit-experience-and-cost-engine-2026-11-30.md).
