-- Support the exact lead-filtered Activity and payment history reads.
-- Non-unique, partial indexes: no row changes, policy changes or new grants.
-- Fail rather than wait behind active writers; both indexes are atomic.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

create index palmstead_activity_lead_history_idx
  on public.activity_log (lead_id, created_at desc, id)
  where lead_id is not null;

create index palmstead_payment_lead_history_idx
  on public.payments (lead_id, id)
  where lead_id is not null;

commit;
