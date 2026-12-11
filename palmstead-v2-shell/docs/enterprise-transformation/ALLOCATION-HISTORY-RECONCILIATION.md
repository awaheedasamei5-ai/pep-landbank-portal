# Allocation history reconciliation

11 December 2026 · Follow-up to PAL-FIN-002

## Read-only findings

The finance release's guard is enabled. Four clients still have more than one historical active-status allocation request. Every request in those four groups was created by 5 September 2026.

| Group | Recorded state | Inventory evidence | Disposition |
| --- | --- | --- | --- |
| 1–3 | Two allocated requests per client | Six distinct plots. Each label matches one allocated inventory row and no row is linked to a different client. All six rows lack a direct lead link. In each group only one of two names matches the current lead, and none of the six contact numbers match the current lead. | Preserve both requests. Review signed authorization, the original plot register and client identity before assigning links. One client may legitimately have more than one plot. |
| 4 | Two pending requests on one archived client | Both are below the current eligibility threshold. Neither names a plot, suggestion or authorization document. | Exclude from live work. Preserve the rows and review archival disposition separately. |
| Other archived work | One additional pending request on an archived client | The three archived pending requests have one allocation SMS outbox row in total and zero queued, pending or sending rows. | Apply the same queue and workflow rule with no changes to historical records. |

The first issue is linked inventory provenance. Neither distinct labels nor matching agent keys establish ownership. This audit leaves all six inventory rows and all original requests intact. An authorized reviewer can reconcile each plot against source approval evidence and record the decision before any data correction. Do not consolidate the records on client name, agent key or apparent duplicate count alone.

## Safeguard

Allocation queues show an open request only when its related lead is visible and confirmed active. Allocated history remains visible under existing access rules. The existing trigger still prevents new duplicate requests and now also blocks creation or workflow progression on an archived or missing lead. A cancellation remains possible. When two operations compete for the same client, progression can return a refresh-and-retry error rather than waiting while holding the request lock.

## Release verification

The migration replaces the existing trigger function and leaves data rows untouched. Rehearse it with historical rows, current requests, archived clients and competing sessions. Check desktop and mobile application queues using synthetic data. Verify the release schema before publishing the app. The previous function and application build are the scoped rollback references.
