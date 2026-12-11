# Operations Calendar rebuild

Keep Operations projects, staff permissions, reminders and existing task data. Rebuild the scheduling experience from the current supported calendar and task APIs instead of replacing the underlying workflow or copying Google branding.

1. Calendar-first toolbar: visible Day, Week, Month and Agenda choices; accessible previous/next, Today and jump-to-date; Ghana date/time remains authoritative. Week on desktop and Agenda on phone; a manual view is not overwritten on resize. Schedule a task on the focused date without implying it already exists.
2. Composers and edits: quick task/meeting entry, date range selection, schedule owner shown before saving, distinct unscheduled and timed work, exact slot conflict detection, optimistic interaction only with clear confirmation or revert. Preserve linked records and recurrence scope. Audit drag/resize/retry against the same slot checks as the form.
3. Reminders: keep task SMS and device preferences distinct. Verify due-time worker once per task/version, no duplicate alerts on retry, obsolete reminders suppressed on move/cancel, and clear unavailable states. Do not send real SMS or device pushes during local QA.
4. Coverage: approved leave as an all-day marker, not a task or an attendance write. Management sees allowed team schedules only; error and stale data visibly distinguished from empty. Test handheld and desktop, Staff and Management, with usual concurrent schedules.
5. Release incrementally. Build on the live task-overlap fix and confirm exact source and signed-in behavior before widening deployment.

## Local verification: moving and resizing tasks

The calendar now checks the assigned staff member's destination slot before saving a timed task move or resize. Rejected moves restore the original position and explain why. Tasks keep Ghana time even when the browser uses another time zone. Calendar drag does not convert timed work into all-day work or create multi-day tasks. Completed tasks do not expose editing handles. Meetings still use their existing edit path.

Desktop Chromium with fictional Operations data verified an occupied slot, a failed slot check, a rejected save, a successful cross-day drag with the original start and end times, and an end-time resize. The phone due-date, task overlap and calendar-control checks still passed. No production records changed; handling of queued SMS and device reminders after rescheduling still needs separate verification.
