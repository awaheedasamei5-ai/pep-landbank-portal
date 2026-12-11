begin;
-- Staged evidence stays separate from the effective closure table shared by
-- Leave, Attendance and Site Visit eligibility. This migration changes no dates.
create table public.ghana_holiday_evidence (
  id uuid primary key default gen_random_uuid(),
  holiday_key text not null check (holiday_key ~ '^[a-z][a-z0-9_]{1,47}$'),
  label text not null check (length(trim(label)) between 1 and 120),
  observed_date date not null,
  source_url text not null check (source_url ~ '^https://mint\.gov\.gh/(documents|media/press-releases)/[a-z0-9-]+$'),
  source_sha256 text not null check (source_sha256 ~ '^[a-f0-9]{64}$'),
  received_at timestamptz not null default now(),
  state text not null default 'staged' check (state in ('staged','applied','already_configured','review')),
  decision_reason text,
  decided_at timestamptz,
  unique (holiday_key, observed_date, source_url, source_sha256)
);
create index ghana_holiday_evidence_key_date on public.ghana_holiday_evidence(holiday_key, observed_date);
alter table public.ghana_holiday_evidence enable row level security;
revoke all on public.ghana_holiday_evidence from public, anon, authenticated, service_role;
grant select on public.ghana_holiday_evidence to service_role;
grant insert (holiday_key,label,observed_date,source_url,source_sha256) on public.ghana_holiday_evidence to service_role;

create function public.activate_verified_ghana_holiday(p_id uuid)
returns text
language plpgsql
security definer
set search_path=''
set row_security=off
as $$
declare
  v public.ghana_holiday_evidence%rowtype;
  v_today date := (now() at time zone 'Africa/Accra')::date;
  v_result text;
  v_reason text;
begin
  select * into v from public.ghana_holiday_evidence where id=p_id for update;
  if not found then raise exception 'Holiday evidence not found' using errcode='22023'; end if;
  if v.state <> 'staged' then return v.state; end if;

  -- Serializes publishers with each other and with the Leave approval guard.
  -- Never lock leave request rows while holding this lock.
  lock table public.leave_holidays in share row exclusive mode;
  if v.observed_date < v_today or v.observed_date > v_today + 400 then
    v_result := 'review'; v_reason := 'Effective date is outside the automatic publication window';
  elsif exists (
    select 1 from public.ghana_holiday_evidence e
    where e.holiday_key=v.holiday_key
      and e.observed_date >= pg_catalog.make_date(extract(year from v.observed_date)::integer,1,1)
      and e.observed_date < pg_catalog.make_date(extract(year from v.observed_date)::integer+1,1,1)
      and e.observed_date<>v.observed_date
  ) then
    v_result := 'review'; v_reason := 'More than one observed date for this holiday and year';
  elsif exists (select 1 from public.leave_holidays h where h.holiday_date=v.observed_date) then
    v_result := 'already_configured'; v_reason := 'Existing closure preserved; no overwrite';
  elsif exists (
    select 1 from public.leave_requests r
    where r.status='approved' and r.dates ? pg_catalog.to_char(v.observed_date,'YYYY-MM-DD')
  ) then
    v_result := 'review'; v_reason := 'Approved leave exists on the proposed closure date';
  else
    insert into public.leave_holidays(holiday_date,name,is_recurring_eid)
    values(v.observed_date,v.label,false);
    v_result := 'applied'; v_reason := 'New verified national closure';
  end if;

  update public.ghana_holiday_evidence set state=v_result, decision_reason=v_reason, decided_at=now() where id=p_id;
  return v_result;
end
$$;
revoke all on function public.activate_verified_ghana_holiday(uuid) from public, anon, authenticated, service_role;
grant execute on function public.activate_verified_ghana_holiday(uuid) to service_role;
commit;
