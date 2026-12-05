-- Two distinct Management-verified Saturday/Sunday duty dates earn one
-- working-day Site Visit leave. Credits are separate from annual leave.
create table public.site_visit_comp_leave_requests (
  id uuid primary key default gen_random_uuid(),
  manager_id uuid not null references public.profiles(id),
  leave_date date not null,
  reason text not null check (length(btrim(reason)) between 5 and 1000),
  status text not null default 'pending' check (status in ('pending','approved','declined','cancelled')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.profiles(id),
  decision_note text,
  check ((status in ('approved','declined')) = (decided_at is not null))
);
create unique index site_visit_one_live_comp_leave_date on public.site_visit_comp_leave_requests(manager_id,leave_date)
  where status in ('pending','approved');

create table public.site_visit_comp_leave_units (
  id uuid primary key default gen_random_uuid(),
  duty_id uuid not null unique references public.site_visit_manager_duties(id),
  manager_id uuid not null references public.profiles(id),
  duty_date date not null,
  earned_at timestamptz not null default now(),
  request_id uuid references public.site_visit_comp_leave_requests(id),
  used_at timestamptz,
  unique(manager_id,duty_date),
  check (used_at is null or request_id is not null)
);
create index site_visit_comp_units_balance on public.site_visit_comp_leave_units(manager_id,request_id,duty_date);

create table public.site_visit_comp_leave_events (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.site_visit_comp_leave_requests(id),
  actor_id uuid not null references public.profiles(id),
  event_type text not null check (event_type in ('requested','approved','declined','cancelled')),
  note text not null default '',
  occurred_at timestamptz not null default now()
);

alter table public.site_visit_comp_leave_requests enable row level security;
alter table public.site_visit_comp_leave_units enable row level security;
alter table public.site_visit_comp_leave_events enable row level security;
revoke all on public.site_visit_comp_leave_requests,public.site_visit_comp_leave_units,public.site_visit_comp_leave_events from anon;
grant select on public.site_visit_comp_leave_requests,public.site_visit_comp_leave_units,public.site_visit_comp_leave_events to authenticated;

create or replace function public.site_visit_comp_is_management()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and p.role='manager');
$$;
revoke all on function public.site_visit_comp_is_management() from public,anon;
grant execute on function public.site_visit_comp_is_management() to authenticated;

create policy site_visit_comp_requests_read on public.site_visit_comp_leave_requests for select to authenticated
  using (manager_id=(select auth.uid()) or public.site_visit_comp_is_management());
create policy site_visit_comp_units_read on public.site_visit_comp_leave_units for select to authenticated
  using (manager_id=(select auth.uid()) or public.site_visit_comp_is_management());
create policy site_visit_comp_events_read on public.site_visit_comp_leave_events for select to authenticated
  using (exists(select 1 from public.site_visit_comp_leave_requests r where r.id=request_id
    and (r.manager_id=(select auth.uid()) or public.site_visit_comp_is_management())));

create or replace function public.site_visit_credit_weekend_duty()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status='completed' and (tg_op='INSERT' or old.status is distinct from 'completed')
    and extract(isodow from new.duty_date) in (6,7) then
    insert into public.site_visit_comp_leave_units(duty_id,manager_id,duty_date)
      values(new.id,new.manager_id,new.duty_date)
      on conflict(manager_id,duty_date) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.site_visit_credit_weekend_duty() from public,anon,authenticated;
create trigger site_visit_credit_weekend_duty after insert or update of status on public.site_visit_manager_duties
  for each row execute function public.site_visit_credit_weekend_duty();
-- Migration is also safe if an already verified duty preceded its deployment.
insert into public.site_visit_comp_leave_units(duty_id,manager_id,duty_date)
select d.id,d.manager_id,d.duty_date from public.site_visit_manager_duties d
where d.status='completed' and extract(isodow from d.duty_date) in (6,7)
on conflict(manager_id,duty_date) do nothing;

create or replace function public.site_visit_request_comp_leave(p_leave_date date,p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_request uuid; v_reserved integer;
begin
  if v_actor is null or not exists(select 1 from public.profiles p where p.id=v_actor and p.active
    and exists(select 1 from public.site_visit_duty_managers m where m.profile_id=p.id and m.active)) then
    raise exception 'Active Site Visit manager access required.' using errcode='42501'; end if;
  if p_leave_date is null or p_leave_date <= (now() at time zone 'Africa/Accra')::date
    or extract(isodow from p_leave_date) not between 1 and 5
    or length(btrim(coalesce(p_reason,''))) not between 5 and 1000 then
    raise exception 'Choose a future working day and give a reason.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_actor::text,0));
  if exists(select 1 from public.leave_holidays h where h.holiday_date=p_leave_date)
    or exists(select 1 from public.site_visit_manager_duties d where d.manager_id=v_actor
      and d.duty_date=p_leave_date and d.status in ('scheduled','submitted'))
    or exists(select 1 from public.leave_requests r join public.profiles p on p.agent_key=r.agent_key
      where p.id=v_actor and r.status in ('planned','pending','approved','rescheduled') and r.dates ? p_leave_date::text)
    or exists(select 1 from public.site_visit_comp_leave_requests r where r.manager_id=v_actor
      and r.leave_date=p_leave_date and r.status in ('pending','approved')) then
    raise exception 'This day is unavailable for Site Visit leave.' using errcode='23514'; end if;
  if (select count(*) from public.site_visit_comp_leave_units u where u.manager_id=v_actor and u.request_id is null) < 2 then
    raise exception 'Two verified weekend duties are required for one working day.' using errcode='23514'; end if;
  insert into public.site_visit_comp_leave_requests(manager_id,leave_date,reason)
    values(v_actor,p_leave_date,btrim(p_reason)) returning id into v_request;
  with available as (select u.id from public.site_visit_comp_leave_units u
    where u.manager_id=v_actor and u.request_id is null order by u.duty_date,u.id limit 2 for update)
  update public.site_visit_comp_leave_units u set request_id=v_request
    from available a where u.id=a.id;
  get diagnostics v_reserved = row_count;
  if v_reserved<>2 then raise exception 'Duty balance changed. Please retry.' using errcode='40001'; end if;
  insert into public.site_visit_comp_leave_events(request_id,actor_id,event_type,note)
    values(v_request,v_actor,'requested',btrim(p_reason));
  return v_request;
end;
$$;
revoke all on function public.site_visit_request_comp_leave(date,text) from public,anon;
grant execute on function public.site_visit_request_comp_leave(date,text) to authenticated;

create or replace function public.site_visit_decide_comp_leave(p_request_id uuid,p_approve boolean,p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_request public.site_visit_comp_leave_requests%rowtype;
begin
  if not public.site_visit_comp_is_management() then raise exception 'Management access required.' using errcode='42501'; end if;
  if p_approve is null or length(btrim(coalesce(p_note,'')))<5 then
    raise exception 'Choose a decision and give a reason.' using errcode='22023'; end if;
  select * into v_request from public.site_visit_comp_leave_requests where id=p_request_id for update;
  if v_request.id is null or v_request.status<>'pending' or v_request.manager_id=v_actor then
    raise exception 'A different manager must review a pending request.' using errcode='42501'; end if;
  if p_approve then
    if v_request.leave_date <= (now() at time zone 'Africa/Accra')::date
      or exists(select 1 from public.leave_holidays h where h.holiday_date=v_request.leave_date)
      or exists(select 1 from public.site_visit_manager_duties d where d.manager_id=v_request.manager_id
        and d.duty_date=v_request.leave_date and d.status in ('scheduled','submitted'))
      or exists(select 1 from public.leave_requests r join public.profiles p on p.agent_key=r.agent_key
        where p.id=v_request.manager_id and r.status in ('planned','pending','approved','rescheduled')
          and r.dates ? v_request.leave_date::text)
      or (select count(*) from public.site_visit_comp_leave_units u where u.request_id=p_request_id and u.used_at is null)<>2 then
      raise exception 'Leave date or duty balance changed. Return this request for review.' using errcode='23514'; end if;
    update public.site_visit_comp_leave_units set used_at=now() where request_id=p_request_id;
  else
    update public.site_visit_comp_leave_units set request_id=null where request_id=p_request_id and used_at is null;
  end if;
  update public.site_visit_comp_leave_requests set status=case when p_approve then 'approved' else 'declined' end,
    decided_at=now(),decided_by=v_actor,decision_note=btrim(p_note) where id=p_request_id;
  insert into public.site_visit_comp_leave_events(request_id,actor_id,event_type,note)
    values(p_request_id,v_actor,case when p_approve then 'approved' else 'declined' end,btrim(p_note));
end;
$$;
revoke all on function public.site_visit_decide_comp_leave(uuid,boolean,text) from public,anon;
grant execute on function public.site_visit_decide_comp_leave(uuid,boolean,text) to authenticated;

create or replace function public.site_visit_cancel_comp_leave(p_request_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_request public.site_visit_comp_leave_requests%rowtype;
begin
  select * into v_request from public.site_visit_comp_leave_requests where id=p_request_id for update;
  if v_request.id is null or v_request.manager_id<>v_actor or v_request.status<>'pending' then
    raise exception 'Only your pending request can be cancelled.' using errcode='42501'; end if;
  update public.site_visit_comp_leave_units set request_id=null where request_id=p_request_id and used_at is null;
  update public.site_visit_comp_leave_requests set status='cancelled' where id=p_request_id;
  insert into public.site_visit_comp_leave_events(request_id,actor_id,event_type)
    values(p_request_id,v_actor,'cancelled');
end;
$$;
revoke all on function public.site_visit_cancel_comp_leave(uuid) from public,anon;
grant execute on function public.site_visit_cancel_comp_leave(uuid) to authenticated;

create or replace function public.site_visit_guard_leave_comp()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_manager_id uuid;
begin
  if new.status in ('planned','pending','approved','rescheduled') then
    select p.id into v_manager_id from public.profiles p where p.agent_key=new.agent_key;
    if exists(select 1 from public.site_visit_comp_leave_requests r where r.manager_id=v_manager_id
      and r.status in ('pending','approved') and new.dates ? r.leave_date::text) then
      raise exception 'A selected day is reserved as Site Visit compensatory leave.' using errcode='23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.site_visit_guard_leave_comp() from public,anon,authenticated;
create trigger site_visit_guard_leave_comp before insert or update on public.leave_requests
  for each row execute function public.site_visit_guard_leave_comp();

