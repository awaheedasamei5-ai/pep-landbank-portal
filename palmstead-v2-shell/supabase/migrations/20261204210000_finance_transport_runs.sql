-- A transport target is planning data. A run is a separately reviewed schedule.
-- Neither creates a vault journal or represents money paid.
create table public.finance_transport_runs (
  id uuid primary key default gen_random_uuid(),
  month date not null check (extract(day from month) = 1),
  version integer not null check (version > 0),
  status text not null default 'draft' check (status in ('draft','submitted','approved','rejected')),
  total_pesewas bigint not null check (total_pesewas >= 0),
  staff_count integer not null check (staff_count > 0),
  week_count integer not null check (week_count in (4,5)),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  review_note text not null default '' check (length(review_note) <= 1000),
  unique (month,version)
);
create unique index finance_transport_one_open_run
  on public.finance_transport_runs(month) where status in ('draft','submitted','approved');

create table public.finance_transport_allocations (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.finance_transport_runs(id),
  profile_id uuid not null references public.profiles(id),
  target_version_id uuid not null references public.finance_transport_target_versions(id),
  payout_date date not null,
  amount_pesewas bigint not null check (amount_pesewas >= 0),
  unique (run_id,profile_id,payout_date)
);
create index finance_transport_allocation_staff
  on public.finance_transport_allocations(profile_id,payout_date);

create table public.finance_transport_run_events (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.finance_transport_runs(id),
  from_status text,
  to_status text not null,
  actor_id uuid not null references public.profiles(id),
  note text not null default '',
  created_at timestamptz not null default now()
);

alter table public.finance_transport_runs enable row level security;
alter table public.finance_transport_allocations enable row level security;
alter table public.finance_transport_run_events enable row level security;
revoke all on public.finance_transport_runs, public.finance_transport_allocations,
  public.finance_transport_run_events from public, anon, authenticated;
grant select on public.finance_transport_runs, public.finance_transport_allocations,
  public.finance_transport_run_events to authenticated;
create policy finance_transport_runs_manager_read on public.finance_transport_runs
  for select to authenticated using ((select public.finance_transport_can_manage()));
create policy finance_transport_allocations_manager_read on public.finance_transport_allocations
  for select to authenticated using ((select public.finance_transport_can_manage()));
create policy finance_transport_events_manager_read on public.finance_transport_run_events
  for select to authenticated using ((select public.finance_transport_can_manage()));

create or replace function public.finance_create_transport_run(p_month date, p_allocations jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_staff public.profiles%rowtype;
  v_target public.finance_transport_target_versions%rowtype;
  v_run uuid;
  v_version integer;
  v_weeks integer;
  v_staff_count integer := 0;
  v_total bigint := 0;
  v_count integer;
  v_sum bigint;
  v_min bigint;
  v_distinct integer;
begin
  if v_actor is null or not public.finance_transport_can_manage() then
    raise exception 'Transport scheduling requires an active finance approver' using errcode = '42501';
  end if;
  if p_month is null or extract(day from p_month) <> 1 or p_month < date '2020-01-01'
    or p_allocations is null or jsonb_typeof(p_allocations) <> 'array' then
    raise exception 'Choose a valid month and schedule' using errcode = '23514';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('transport-run:' || p_month::text,0));
  if exists (select 1 from public.finance_transport_runs where month = p_month
    and status in ('draft','submitted','approved')) then
    raise exception 'A draft, submitted, or approved schedule already exists for this month' using errcode = '23505';
  end if;
  select count(*) into v_weeks from pg_catalog.generate_series(
    p_month, (p_month + interval '1 month - 1 day')::date, interval '1 day') d
    where extract(dow from d) = 5;
  if v_weeks not in (4,5) then
    raise exception 'The selected month has no valid Friday schedule' using errcode = '23514';
  end if;
  for v_staff in select * from public.profiles where active is true and agent_key is not null loop
    v_staff_count := v_staff_count + 1;
    select * into v_target from public.finance_transport_target_versions t
      where t.profile_id = v_staff.id and t.effective_month <= p_month
      order by t.effective_month desc, t.version desc limit 1;
    if v_target.id is null then
      raise exception 'Every active staff member needs a transport target before a run can be saved' using errcode = '23514';
    end if;
    select count(*), coalesce(sum((item->>'amount_pesewas')::bigint),0),
      min((item->>'amount_pesewas')::bigint), count(distinct (item->>'amount_pesewas')::bigint)
      into v_count,v_sum,v_min,v_distinct
    from jsonb_array_elements(p_allocations) item
    where (item->>'profile_id')::uuid = v_staff.id;
    if v_count <> v_weeks or v_sum <> v_target.amount_pesewas
      or v_min < 0 or (v_target.amount_pesewas > 0 and (v_min = 0 or v_distinct <> v_weeks))
      or (v_target.amount_pesewas = 0 and v_distinct <> 1) then
      raise exception 'Weekly amounts must be positive, distinct and reconcile to each target' using errcode = '23514';
    end if;
    v_total := v_total + v_target.amount_pesewas;
  end loop;
  if v_staff_count = 0 or jsonb_array_length(p_allocations) <> v_staff_count * v_weeks then
    raise exception 'The schedule must include every active staff member and Friday' using errcode = '23514';
  end if;
  if exists (select 1 from jsonb_array_elements(p_allocations) item
    where (item->>'payout_date')::date < p_month
      or (item->>'payout_date')::date >= (p_month + interval '1 month')::date
      or extract(dow from (item->>'payout_date')::date) <> 5) then
    raise exception 'Payout dates must be Fridays in the selected month' using errcode = '23514';
  end if;
  if exists (select 1 from (select item->>'profile_id' profile_id,
      item->>'payout_date' payout_date, count(*) n
      from jsonb_array_elements(p_allocations) item group by 1,2) x where n <> 1) then
    raise exception 'A staff member cannot have two amounts for the same Friday' using errcode = '23514';
  end if;
  select coalesce(max(version),0)+1 into v_version from public.finance_transport_runs where month=p_month;
  insert into public.finance_transport_runs(month,version,total_pesewas,staff_count,week_count,created_by)
    values(p_month,v_version,v_total,v_staff_count,v_weeks,v_actor) returning id into v_run;
  insert into public.finance_transport_allocations
    (run_id,profile_id,target_version_id,payout_date,amount_pesewas)
  select v_run,p.id,t.id,(item->>'payout_date')::date,(item->>'amount_pesewas')::bigint
  from jsonb_array_elements(p_allocations) item
  join public.profiles p on p.id=(item->>'profile_id')::uuid
  join lateral (select id from public.finance_transport_target_versions t
    where t.profile_id=p.id and t.effective_month <= p_month
    order by t.effective_month desc,t.version desc limit 1) t on true;
  insert into public.finance_transport_run_events(run_id,to_status,actor_id,note)
    values(v_run,'draft',v_actor,'Draft schedule saved');
  return v_run;
end;
$$;
revoke all on function public.finance_create_transport_run(date,jsonb) from public, anon;
grant execute on function public.finance_create_transport_run(date,jsonb) to authenticated;

create or replace function public.finance_advance_transport_run(
  p_run_id uuid, p_action text, p_note text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_run public.finance_transport_runs%rowtype;
  v_next text;
  v_current uuid;
begin
  if v_actor is null or not public.finance_transport_can_manage() then
    raise exception 'Transport review requires an active finance approver' using errcode = '42501';
  end if;
  if length(coalesce(p_note,'')) > 1000 then
    raise exception 'Review note is too long' using errcode = '23514';
  end if;
  select * into v_run from public.finance_transport_runs where id=p_run_id for update;
  if v_run.id is null then raise exception 'Schedule not found' using errcode = 'P0002'; end if;
  if p_action = 'submit' and v_run.status = 'draft' and v_run.created_by = v_actor then
    v_next := 'submitted';
  elsif p_action = 'approve' and v_run.status = 'submitted' and v_run.created_by <> v_actor then
    v_next := 'approved';
    if exists (select 1 from public.finance_transport_allocations a
      where a.run_id=v_run.id and (not exists (
        select 1 from public.profiles p where p.id=a.profile_id and p.active is true and p.agent_key is not null)
        or a.target_version_id <> (select t.id from public.finance_transport_target_versions t
          where t.profile_id=a.profile_id and t.effective_month <= v_run.month
          order by t.effective_month desc,t.version desc limit 1)))
      or (select count(distinct profile_id) from public.finance_transport_allocations where run_id=v_run.id)
        <> (select count(*) from public.profiles where active is true and agent_key is not null) then
      raise exception 'Staff roster or targets changed; reject and rebuild the schedule' using errcode = '23514';
    end if;
  elsif p_action = 'reject' and v_run.status in ('draft','submitted') then
    v_next := 'rejected';
    if length(trim(coalesce(p_note,''))) < 8 then
      raise exception 'Explain the rejection in at least 8 characters' using errcode = '23514';
    end if;
  else
    raise exception 'This transition requires a different reviewer or an eligible status' using errcode = '23514';
  end if;
  update public.finance_transport_runs set status=v_next,
    submitted_at=case when v_next='submitted' then now() else submitted_at end,
    reviewed_by=case when v_next in ('approved','rejected') then v_actor else reviewed_by end,
    reviewed_at=case when v_next in ('approved','rejected') then now() else reviewed_at end,
    review_note=case when v_next in ('approved','rejected') then trim(coalesce(p_note,'')) else review_note end
    where id=p_run_id;
  insert into public.finance_transport_run_events(run_id,from_status,to_status,actor_id,note)
    values(p_run_id,v_run.status,v_next,v_actor,trim(coalesce(p_note,'')));
end;
$$;
revoke all on function public.finance_advance_transport_run(uuid,text,text) from public, anon;
grant execute on function public.finance_advance_transport_run(uuid,text,text) to authenticated;

create or replace function public.finance_my_transport_schedule(p_month date)
returns table(payout_date date,amount_pesewas bigint,run_status text)
language sql stable security definer set search_path = '' as $$
  select a.payout_date,a.amount_pesewas,r.status
  from public.finance_transport_allocations a
  join public.finance_transport_runs r on r.id=a.run_id
  join public.profiles p on p.id=a.profile_id
  where p.id=(select auth.uid()) and p.active is true
    and r.month=p_month and r.status='approved'
  order by a.payout_date;
$$;
revoke all on function public.finance_my_transport_schedule(date) from public, anon;
grant execute on function public.finance_my_transport_schedule(date) to authenticated;

