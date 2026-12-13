# Payment register and balance evidence

13 December 2026 · PALMSTEAD V2 enterprise programme

## Mandate and release order

The enterprise directive starts with the approval lineage across Finance, client balances, receipts, collections and allocation. The December 11 controlled audit covered approval and corrections, and subsequent releases addressed the defects recorded there. This section covers a different boundary in that same lineage: whether staff can retrieve all relevant records and whether management can trust the resulting balance exception evidence.

The next section is access and workflow consistency across Pipeline, allocation and private documents. Start that section with its own evidence and plan after this release has been verified. Performance comes after the authorization and transition inventory. Recovery execution remains paused by the owner. The December 11 reconciliation documents and plan 30 remain the reference for business policy.

## Phase 1 · Establish the baseline and reproduce the gaps

Use the exact V2 production tree on `rebuild`, initially `25417d71`. Record the current production alias and the prior deployment as the rollback target. Trace UI, read queries, scope and source record for each outcome.

| ID | Surface | Observed cause | Reproduction and expected result |
| --- | --- | --- | --- |
| FIN-EVID-01 | Finance Payments | A single 300-row limit without pagination conceals older payments, proof, receipts and corrections. | A 301-row synthetic register gives access to row 301 and shows how many visible records are loaded. |
| FIN-EVID-02 | Data Check and Client 360 | Unpaginated reads can stop at the API cap. Data Check also shares one payment query key across roles and can report a clean scan after an input failure. | Exercise capped, short, duplicate and failed pages, a staff scope, a reassigned lead and a role switch. A failed financial scan withholds both its exceptions and the clean verdict. |
| FIN-EVID-03 | Data Check, Client 360 and dossier | The comparison applies a whole-cedi tolerance. The dossier compares pooled totals and can hide offsetting differences across distinct leads. | Keep differences down to one pesewa and the direction per lead. Exhibit two leads with equal and opposite discrepancies even when the client aggregate matches. |
| FIN-EVID-04 | Posted-payment refresh | The Data Check caches have no invalidation in the shared posted-payment refresh. | Approval, void and corrected approval invalidate the financial scan alongside the existing Finance, Home and client history views. |

The benchmark is an exception review linked to existing financial movements, consistent with [ERPNext Payment Reconciliation](https://docs.frappe.io/erpnext/payment-reconciliation). [Supabase range](https://supabase.com/docs/reference/javascript/range) and [PostgreSQL LIMIT and OFFSET](https://www.postgresql.org/docs/current/queries-limit.html) define ordering and range behavior for bounded reads. Source findings and synthetic results establish application behavior. The size and frequency of production anomalies are outside this test.

## Phase 2 · Establish the data and access contract

- Finance reads rows visible under the existing payments policy. Retain newest-created order, use the payment ID as a deterministic tie-breaker, and expose a bounded page with an exact visible count. Use server-facing pagination with explicit loading and retry feedback. Keep the review queue and its approval contract independent.
- Data Check scans active pipeline records. Management scans the permitted company scope. Staff scans current own leads, excluding the Company Leads workspace. Fetch payments against those exact lead IDs and retain Supabase RLS as the authorization boundary. Use the viewer, role and demo mode in the query key. The Management-wide exception register also requires the company-wide payment-read permission before claiming coverage.
- Verify input page counts and IDs, reject out-of-scope or repeated rows, and fail closed when pagination cannot finish. Cancel reads on view changes where the query supports a signal. A set of verified REST pages does not provide a database snapshot. Review operators must still confirm source records before any correction.
- Group comparisons by lead ID and sum approved monetary amounts in integer pesewas. Preserve the existing approved-or-unset interpretation for legacy imports in these review surfaces. Pending, declined, needs-correction and voided entries contribute zero. Continue to show possible exceptions without inferring which source is correct.
- No financial writes, migrations, permission expansion, receipt number changes, provider changes or messages are part of this section.

## Phase 3 · Implement the end-to-end repair

1. Add the Finance register loader and wire bounded server-side pages to the existing ledger actions. Show the current visible range and count. An incomplete page must surface a retry. Preserve receipt, original proof, void and correction entry points.
2. Add scoped, verified lead and payment reads for Data Check and client history. Reuse the existing complete-page reader and the exact-ID batching helper. Update the current posted-payment invalidation to include Data Check. Preserve the demo path.
3. Share the per-lead balance comparison between the Data Check exception list, hygiene warning, Client 360 and dossier. Display meaningful failure states. Preserve fixed two-decimal display and report source records as linked evidence.
4. Keep the existing design system and placement. Make ledger navigation accessible by keyboard and usable on narrow screens. The company-wide review remains Management-only.

## Phase 4 · Race, data and browser verification

| Test | Required evidence |
| --- | --- |
| Canonical money | Zero, single-pesewa discrepancy, fraction sums, equal and opposite leads, non-posted entries, legacy null status and invalid amounts |
| Normal and heavy registers | 0, exact page boundary, more than 300 rows, equal timestamps, oldest record actions, verified visible count and no repeated IDs |
| Interrupted reads | API cap, missing count, duplicate ID, failed next page, changed count and a successful retry |
| Scope | Active Management and Staff, reassigned lead and original payment owner, inactive profile, unrelated lead, revoked broad permission and separate cache keys |
| Consistency | Same synthetic per-lead evidence in scan, Client 360 and dossier. Approval or void refresh invalidates all consumers without changing financial rules |
| Browser | Finance desktop and mobile, keyboard page access, attached proof and receipt actions retained. All test records and RPC replies intercepted |
| Release | Full unit suite and build pass, exact candidate tree deploys from `rebuild`, production smoke uses fictional responses, recent deployment errors checked |

Avoid real client accounts and data in the test environment. The standard preview is connected to the production backend, so exercise writes only through intercepted or isolated fixtures. Do not invoke live SMS, WhatsApp, or other delivery.

## Phase 5 · Release, verify and hand off

Build and run the complete test suite locally. Publish a single related release, wait for GitHub CI and the Vercel preview, then merge only to V2 `rebuild`. Verify the exact tested tree, production alias and synthetic browser behavior. Record the released commit, deployment, observed measurements and any known gaps. Revert the application release if financial evidence becomes incomplete or role visibility changes unexpectedly. There is no database rollback for this section.

After release, take the Pipeline and allocation access section from source inventory into a separate phased plan, beginning with the transition matrix and isolated authorization tests. Keep architectural decisions and open work in the programme register.

## Verification record

- Local production build and 344 unit tests passed on the release candidate. Added coverage for minor-unit comparisons, ranges beyond the old ledger cap, API page caps, role scope, original-versus-current ownership, rejected scans, aborts and mutation/realtime refresh.
- Chromium at 1440 px Management and 390 px Staff traversed all 301 fictional ledger entries, recovered from a short response, and reached the oldest proof and receipt actions. The failed Data Check scan withheld its clean verdict. On retry, the Management queue displayed the two opposite one-pesewa differences. Staff saw only its own scoped mismatch.
- Extracted text from the generated client dossier showed both per-lead differences with the correct sign despite matching aggregate totals. The matched control dossier had no reconciliation warning.
- The test coverage uses real application reads and rendering over intercepted transport. It confirms query scope and failure behavior. It does not measure production discrepancy counts, revalidate every hosted policy, or certify a synchronized database snapshot across independently fetched pages.
