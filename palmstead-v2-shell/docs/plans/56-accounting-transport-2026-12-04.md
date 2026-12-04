# Accounting transportation programme — 4 December 2026

## Decision and boundary

Transportation is a separate Accounting layer. A monthly target is an approved planning input, a weekly schedule is a proposed disbursement, and a payment is a separate verified vault transaction. None of these states may be inferred from payroll salary, an approved request, or an entered target. Do not copy amounts into payroll or assume Ghana tax treatment until Management approves a policy. Existing staff names come from active profiles; a new account appears with an unset target.

The four undated legacy Site Visit forms are excluded from this programme. They remain unresolved evidence and must not be assigned dates or costs by inference.

## Research and reuse

- [Frappe HR payroll entry source](https://github.com/frappe/hrms/blob/develop/hrms/payroll/doctype/payroll_entry/payroll_entry.py) and [salary slip source](https://github.com/frappe/hrms/blob/develop/hrms/payroll/doctype/salary_slip/salary_slip.py) inform staff identity, effective assignments, and separate payment state. Their Python runtime is not portable into this Next.js/Postgres application.
- [ERPNext Payment Entry](https://docs.frappe.io/erpnext/payment-entry) separates a recognized obligation from bank/cash movement and reference evidence.
- [Supabase RLS guidance](https://supabase.com/docs/guides/database/postgres/row-level-security) requires database-level access control for financial records, not merely hidden Staff buttons.
- Reuse Palmstead's current active profile roster, finance role assignments, vault ledger, existing Accounting tabs and branded PDF primitives. Do not introduce a second staff directory or a parallel cash balance.

## Staff and Management journeys

Management opens Accounting → Transportation, selects a month and sees every active staff member. A target marked “Not set” stays blank. They set an effective monthly Ghana cedi target, with a reason when revising an existing month. A target of zero explicitly suspends that person's allowance; missing and zero are different states. The target history shows effective month, amount, version, actor, date and reason. Staff names and current status are read from profiles, never typed again.

Management previews the exact payout Fridays for the month and a weekly split. The schedule uses pesewas, totals exactly to each monthly target, and varies week to week whenever a valid variation exists. It is labelled **draft** until reviewed. A preview is not an approval, cash payment or payslip. Staff see their own issued weekly schedule and payment status only after a later approval phase; they do not see other staff targets or draft schedules.

An approved schedule will have a second-person reviewer, immutable allocations, and an audit timeline. A payment run will specify bank or cash vault, payee, amount, date, reference and private proof. Only confirmed posting can mark a week paid. Reversal creates opposite entries, preserving history. Exceptions include inactive staff, a new joiner, insufficient balance, rejected bank transfer, partial settlement and a changed target after some weeks were paid. No automatic bank transfer is performed by this app.

## Data architecture

1. `finance_transport_target_versions`: immutable ID, staff profile ID, effective month (first day), integer monthly pesewas, version, reason, actor and timestamp. A unique staff/month/version key and a transaction lock serialize revisions. The latest version effective on or before a chosen month applies. Historical versions never disappear.
2. `finance_transport_runs`: month, policy snapshot (payout weekday, proration rule, rounding rule), generator, generated time, status and version. A run cannot be approved if any participating staff member has an unset target.
3. `finance_transport_allocations`: run ID, staff profile ID, target version ID, payout date, week ordinal, integer amount, status and snapshots of the relevant names/policy. Sum of rows for staff equals the target. No amount is edited after approval.
4. `finance_transport_events`: append-only transitions with actor, timestamp, reason and prior/new status. A payment/reversal links to an existing vault journal and a private receipt object.
5. A read model joins current roster, applicable target, schedule and verified posting. Report totals come from allocations and ledger links, not independent entry fields.

The first release establishes versioned targets and a deterministic, read-only weekly preview. It creates no payout run, obligation or vault posting.

## Split and calendar rules

The default payout day is Friday in Africa/Accra. Management will see the dates before any run is approved and may configure the policy in the approval phase. There are four or five Fridays per calendar month. For each staff/month, rotate the weights `[85,95,105,115]` or `[80,90,100,110,120]` by a stable staff/month seed. Allocate whole pesewas with largest-remainder rounding so the sum is exact. Reject a positive target when the result contains equal weeks or a zero week; show why and allow Management to adjust the target. This explicitly handles amounts too small to vary. A new month rotates the order. The preview algorithm is pure and must be retested server-side before a schedule becomes payable.

## Security

New finance tables use RLS and no anonymous grants. Only an active Management profile or an explicitly assigned finance head/payroll administrator may write targets through a guarded server function. Direct browser inserts, updates and deletes are denied. Reads of all target versions are Management/finance scoped; Staff never receive colleagues' values. The function derives the actor from `auth.uid()`, validates the active staff identity, uses an advisory lock per staff/month, validates month and amount, and writes append-only revisions. A later approval function requires an independent reviewer. Vault payment APIs recheck rights and account balance under locks. The PDF endpoint applies the same scope as its on-screen source.

## UI layers

- **Overview:** month selector, target coverage, planned total, exception count and a compact weekly distribution chart.
- **Roster and targets:** full-width searchable table on desktop, readable rows on mobile; target editor opens from a staff row. Missing target is explicit.
- **Draft schedule:** week columns with payout dates and exact monthly reconciliation. A single person drill-through shows versions and weekly amounts.
- **Approval and payment:** separate queued, approved and paid views with evidence and audit timeline; unavailable until backend transitions are verified.
- **Reports:** staff/month filters, target versus approved versus paid, prior-month comparison, exception register, exact-scope PDF and CSV. Staff export only their own issued schedule.

Use the Accounting shell's existing tabs, semantic theme tokens and shadcn Table, Field, Select, Dialog, Badge and Chart primitives. Avoid a tall repeating card grid. At phone width, show staff rows and a horizontal week register without clipping totals; test light and dark themes.

## Delivery order and gates

1. **Targets and preview:** add versioned target table/RLS/RPC, roster query, month selector, target history and exact-sum variable split preview. Test active/inactive/unknown staff, manager/Staff/anonymous access, duplicate concurrent revisions, zero/unset distinction, 4/5-week totals and small-target rejection. No money posts.
2. **Draft/approve:** persist a run and allocations atomically, snapshot policy and targets, add independent review, exceptions, regeneration of draft only, and event history. Test concurrent approvals and mid-month changes.
3. **Settlement:** integrate vault source, private proof, bank reference, part/full payout, idempotency, overdraft/overpayment protection, reversal and reconciliation. Test rollback and the exact ledger effect. No live bank action.
4. **Reports and exports:** on-screen comparisons, selected-section PDF/CSV, Management bank instruction and staff statement with timestamps, approvals and masked account fields. Verify every page visually using real-size data.
5. **Cutover and field QA:** Management enters actual targets and payout policy; confirm staff roster and intended vault. Test a reversible fixture and remove it, then test on both account roles and phone widths before each V2 deployment.

## Release language

Do not call the first release “transport payments.” It is a target and draft preview tool. A blank target remains blank; a schedule never means the staff member has been paid. Only a later verified vault posting can support “paid” in the UI or PDF.

