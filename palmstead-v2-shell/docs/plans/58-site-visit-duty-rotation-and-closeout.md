# Site Visit duty rotation, closeout and earned leave

## First review slice

This change contains a side-effect-free weekly rotation model and a CSV download of the existing selected-month assignment register. The model is not yet connected to bookings or staff records. The register is not a forecast. Nothing in this slice publishes an automatic assignment, changes staff leave or sends an SMS.

## 1. Booking and fair weekly roster

- Pipeline and the standalone Site Visits form both save to the same Site Visits register. Register a single reconciliation event there for a new booking, cancellation, reschedule or relevant state change. Do not copy client records between pipelines. Link exact booking IDs to a separate duty outing; multiple bookings for the same real outing do not create multiple turns.
- Decide outing identity before automation: an explicit route/site ID and dated session, not text alone. Preserve the saved visit time. Existing display labels such as Pending are not authoritative confirmation: define the policy for what counts as a confirmed outing, identify old labels, and do not infer it from a weekday.
- Monday through Sunday uses the Ghana civil calendar. First confirmed outing chooses the least-loaded active designated manager available that day; the same person leads later outings that week when eligible. For a required cover slot, use the same ranking among available colleagues. Track completed dates across years and separately count firm future assignments as projected load. Use weekend workload as a fairness tie-breaker where applicable, then oldest last service, then stable ID. Fairness is bounded by actual availability, not by calendar-year reset or deceptive random draws. An audited management exception requires a reason and a separate role; staff cannot select their own or another person's turn.
- Empty weeks and forecast placeholders do not consume a turn; a fully cancelled set with no work can be released and the turn carried. A changed already-notified assignment is not silently overwritten. Reconcile the old and new slots, store reasons/revisions, and notify affected staff only for actual changes. A manager can cover only one outing per date in the conservative initial policy. If no one is available, flag uncovered rather than silently book a person on leave.
- Enforce one active assignment per outing and serialize allocation and leave collision checks over the same resources. Phone/network retries and concurrent bookings must converge on the same duty. No new direct staff write privilege or actor impersonation; identify automatic scheduling separately in the audit history.
- A rolling pre-schedule is a downloadable projection with generated date, week/date, assigned or projected manager, coverage and confirmation status. Scheduled, provisional, needs-cover, cancelled and verified should be distinct. CSV of the current register is first; staff-facing future roster and formatted site report are separate artifacts.

## 2. Notifications

- Transactional outbox keyed by assignment ID, revision and notice type. Queue creation does not equal successful delivery. Only the scheduled server worker can claim, and it must recheck current assignment, role, staff contact, cutoff and cancellation immediately before send. Use one initial duty SMS listing the known dates, then changes only when material. No client names or phone numbers in the SMS.
- Set configurable advance notice and a cutover for late bookings. A previously sent cancellation gets a single correction. Provider timeout with unknown acceptance requires reconciliation rather than automatic blind resend. Track queued, accepted, delivery-confirmed if independently available, failed and uncertain. Do not turn on an external dispatch during fixture testing.
- Research: [Google OR-Tools employee scheduling](https://developers.google.com/optimization/scheduling/employee_scheduling), [Supabase Queues](https://supabase.com/docs/guides/queues), [Supabase Cron](https://supabase.com/docs/guides/cron). Palmstead's existing leave outbox is the closest local implementation pattern.

## 3. Complete the duty before earning leave

1. Assigned manager records attendance and submits the report for the actual outing.
2. Archive a versioned report linked to the exact duty and exact booking IDs. A report for a separate outing on the same date is not proof.
3. Generate a private duty closeout receipt and store an immutable document version, scope, digest, and generation timestamp server-side. A client payment receipt or an unpaid expense request is not proof. If the business means a Finance retirement receipt, integrate the settled Finance workflow instead of silently treating a new document as equivalent.
4. Independent active Management verifies the report and receipt from authoritative rows. Only this verified transition can earn credit. Repeated PDF download, retry or concurrent verification cannot add another credit.
5. Preserve already-earned credits and the existing two distinct verified Saturday/Sunday dates for one working day, even across weekends. Wednesday is rostered but not currently a qualifying weekend duty. Annual leave stays unchanged. Reflect approved earned leave in scheduling and attendance, expose neither category's private reasons to roster viewers, and do not count pending earned requests as time already taken. Review the no-show/partially attended rule before issuing credit automatically.
6. Offer Site Visit reports for authorized date ranges, with assignment and completion status, optional site/manager filters, missing report/receipt, and evidence links only to authorized viewers. Downloads do not send messages or mark anything complete.

## Release gates

- Replay a year of bursty confirmed bookings, empty weeks, reschedules, conflicting leave, different sites on the same day, onboarding and inactive staff, and cross-year load. Compare the forecast with the ledger, not only a balanced mock calendar.
- Isolated concurrent booking/assignment/leave transactions, exact-slot report mismatch, stale receipt, wrong actor, download without generation, provider retry, late cancellation, migration upgrade preserving owed leave and downgrade flag, plus role-specific signed browser and export tests.
- Deploy export separately if approved and verified. Keep automatic assignment, the stricter receipt gate and live SMS disabled until their exact signed and transactional checks pass.
