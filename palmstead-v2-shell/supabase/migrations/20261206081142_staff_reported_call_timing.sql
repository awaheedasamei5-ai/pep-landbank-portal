-- Manual staff reports, not carrier evidence. Historical activity is left untouched.
-- Duration is derived from the timestamps, with one-minute precision; there is no
-- independently writable duration that can disagree with the recorded interval.
alter table public.activity_log
  add column if not exists call_started_at timestamptz,
  add column if not exists call_ended_at timestamptz,
  add constraint activity_log_manual_call_timing_check check (
    (call_started_at is null and call_ended_at is null)
    or (
      call_started_at is not null
      and call_ended_at is not null
      and coalesce(lower(btrim(action)) = 'call', false)
      and isfinite(call_started_at)
      and isfinite(call_ended_at)
      and call_started_at >= timestamptz '2000-01-01 00:00:00+00'
      and call_ended_at >= call_started_at
      and created_at is not null
      and isfinite(created_at)
      and call_ended_at <= created_at
      and date_trunc('minute', call_started_at, 'UTC') = call_started_at
      and date_trunc('minute', call_ended_at, 'UTC') = call_ended_at
    )
  ) not valid;

comment on column public.activity_log.call_started_at is
  'Optional minute-precision staff-reported occurrence; not a carrier-confirmed call start. Null means unknown.';
comment on column public.activity_log.call_ended_at is
  'Optional minute-precision staff-reported occurrence; not a carrier-confirmed call end. Null means unknown.';
