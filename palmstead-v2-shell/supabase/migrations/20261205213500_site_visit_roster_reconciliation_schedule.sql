-- Launch the database-only roster processor once the confirmed-outing UI is live.
-- This job does not call an external service and cannot send SMS.
select cron.schedule(
  'palmstead-site-visit-roster-reconcile',
  '*/5 * * * *',
  'select public.site_visit_apply_roster_changes(20);'
);
