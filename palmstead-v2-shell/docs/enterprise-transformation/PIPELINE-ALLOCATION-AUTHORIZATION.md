# Pipeline and allocation authorization workflow

13 December 2026 · PALMSTEAD V2 enterprise programme

## Baseline and scope

This section follows the payment register release at `c4e3c1eb`. It covers the existing request, suggestion and physical authorization handoff between Pipeline and Allocations. The earlier payment-correction and historical allocation reviews remain in force. Existing allocated plots, cancelled requests, client balances and prior authorization files remain intact. The next delivery after this section begins with the remaining Pipeline document and role matrix, including the separate contract workflow.

## Phase 1 · Trace and reproduce

| Finding | Source evidence | Required behavior |
| --- | --- | --- |
| ALLOC-01 · Incomplete or failed queue reads | The REST queue reads once, and both the full queue and Pipeline treat undefined as no records. Pipeline queries the entire visible queue to answer a single client's eligibility question. | Verify complete pages, scope Pipeline to its exact lead, expose failure and retry, and make the creation decision only from a verified snapshot. |
| ALLOC-02 · Divergent active and historical request decisions | Queue filtering gives history a different interpretation than the first non-cancelled row chosen by Pipeline and the form. Older active duplicates can present conflicting actions. | Apply the existing active statuses consistently. Preserve allocated history, explain duplicate active work, and leave cancelled requests in history. |
| ALLOC-03 · A refreshed suggestion can change the approved plot | The sign-off panel saves the suggestion index. A different plot can occupy that index after refresh. | Tie selection to the exact suggestions and unit layout. Clear the effective selection when either changes. Require a new selection before confirmation. |
| ALLOC-04 · Signed authorization evidence has no direct review path in the sign-off panel | The panel can upload a signed photo or ask the optional AI check, but cannot directly open the current photo and hides mutation errors. Confirmation remains enabled during replacement. | Use the existing private signed URL flow for manual review, show failures, and prevent confirmation while the authorization is being replaced or the queue is refreshing. |

## Phase 2 · Confirm rules and authority

- The deployed threshold and active-lead trigger definitions remain the rules for creation. Only Pending, Awaiting Authorization and Allocated occupy the active request gate. A historical cancellation cannot be reopened by the client.
- Preserve the current Management and authorized allocator roles and existing request visibility under RLS. Scope cache keys by active viewer, role, mode and exact lead. Keep the documented Staff versus Company Leads boundaries intact.
- The existing confirmation RPC remains authoritative for reservation, inventory changes and contract creation. The application verifies what the user is selecting. This section adds no database policy, no backend migration, no approval override and no new messaging.
- The optional AI result remains informational. Manual review uses the existing signed attachment resolver. It does not disclose a raw storage path or persist a new public link. Show authorization errors without forwarding internal details.
- The historic duplicate groups identified on 11 December still require evidence before a data correction. This release surfaces conflicting work and prevents choosing a winner in the browser.

## Phase 3 · Implementation

1. Verify projected reads with the existing exact-count helper and stable ordering. Key filters to the same viewer and lead. Expose retry in the queue, Pipeline and the form.
2. Index active and historical requests consistently. Block duplicate pending or authorization work from becoming a one-click progression, while preserving all allocated history.
3. Bind the user's sign-off selection to the full set of current suggestions and unit types. Withhold confirmation while signed-document replacement is pending or data refresh has started.
4. Add direct private-photo review and actionable failure text for file operations, without expanding storage or AI data access. Apply the existing active-profile check to allocator controls.
5. Retain the server's duplicate response handling and invalidate both exact and queue caches on writes. Do not send a notification as part of a test.

## Phase 4 · Verification

Test Management, allocator and Staff scopes with synthetic fixtures. Include a short page and retry, missing and archived leads, recent versus old allocations, cancelled history, mixed active states and duplicates. Verify that a selected suggestion becomes unavailable when the queue changes. Check signed photo success, denied or blocked tab, upload failure and pending state. Preserve assigned plots, existing RPCs and action permissions.

Run local unit and production builds. Browser fixtures intercept all responses and outbound routes. Review responsive behavior with 1440 px and 390 px viewports. Release only the verified source tree to the existing V2 project and smoke-check the exact production alias. Any future backend transition or attachment-binding change belongs to the separately isolated database phase with recovery evidence.

## Phase 5 · Release and next section

Record observed results, GitHub checks and production deployment here. Revert the application build if the tested role or action constraints regress. Then continue the contract and document-stage entry-point matrix before the cross-app performance baseline.

## Verification record

- The production-mode build and 348 unit tests passed. The new tests cover exact lead scope, a 301-request queue served in capped pages, rejected and out-of-scope responses, historical records and refreshed suggestion identity.
- Chromium verified the queue on Management desktop at 1440 px and Staff mobile at 390 px. A failed queue showed retry instead of an empty result. Duplicate open work was held for review, and archived/cancelled work was absent from active lists. A rejected signed-photo read could be retried successfully. Replacing the suggestions invalidated the selected plot. A rejected photo upload kept confirmation unavailable. Staff did not see the allocator's proof or confirm action.
- Database semantics and private-file read policy were not changed by this application release. The browser fixture exercised existing calls against intercepted transport. The separate server-side authorization completeness finding requires isolated database validation and a verified rollback path before production schema work.
