-- A duty is an identity-bound assignment, never inferred from client bookings.
-- Weekend leave credit will use only Management-verified completed duties.
create table public.site_visit_duty_managers (
  profile_id uuid primary key references public.profiles(id),
  assigned_by uuid not null references public.profiles(id),
  assigned_at timestamptz not null default now(),
  active boolean not null default true
);

create table public.site_visit_manager_duties (
  id uuid primary key default gen_random_uuid(),
  duty_date date not null,
  site text not null check (length(btrim(site)) between 2 and 120),
  manager_id uuid not null references public.profiles(id),
  manager_key text not null,
  manager_name text not null,
  status text not null default 'scheduled' check (status in ('scheduled','submitted','completed','cancelled')),
  revision integer not null default 1 check (revision > 0),
  note text not null default '',
  completion_note text,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  updated_at timestamptz not null default now(),
  check (status <> 'completed' or (submitted_at is not null and reviewed_at is not null)),
  check (status <> 'submitted' or submitted_at is not null)
);
create unique index site_visit_duty_one_live_assignment
  on public.site_visit_manager_duties (duty_date, lower(btrim(site)), manager_id)
  where status <> 'cancelled';
create index site_visit_duty_manager_date on public.site_visit_manager_duties(manager_id,duty_date);
create index site_visit_duty_date on public.site_visit_manager_duties(duty_date,status);

create table public.site_visit_duty_events (
  id bigint generated always as identity primary key,
  duty_id uuid not null references public.site_visit_manager_duties(id),
  actor_id uuid not null references public.profiles(id),
  event_type text not null check (event_type in ('assigned','submitted','verified','returned','cancelled')),
  note text not null default '',
  happened_at timestamptz not null default now()
);

alter table public.site_visit_duty_managers enable row level security;
alter table public.site_visit_manager_duties enable row level security;
alter table public.site_visit_duty_events enable row level security;
revoke all on public.site_visit_duty_managers, public.site_visit_manager_duties, public.site_visit_duty_events from anon;
grant select on public.site_visit_duty_managers, public.site_visit_manager_duties, public.site_visit_duty_events to authenticated;

create or replace function public.site_visit_duty_is_manager()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.active
    and (p.role='manager' or exists (select 1 from public.site_visit_duty_managers m
      where m.profile_id=p.id and m.active)));
$$;
revoke all on function public.site_visit_duty_is_manager() from public,anon;
grant execute on function public.site_visit_duty_is_manager() to authenticated;

create policy site_visit_duty_manager_read on public.site_visit_duty_managers
  for select to authenticated using (public.site_visit_duty_is_manager());
create policy site_visit_duty_read on public.site_visit_manager_duties
  for select to authenticated using (public.site_visit_duty_is_manager());
create policy site_visit_duty_event_read on public.site_visit_duty_events
  for select to authenticated using (public.site_visit_duty_is_manager());

create or replace function public.site_visit_set_duty_manager(p_agent_key text,p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; v_target uuid;
begin
  select id into v_actor from public.profiles where id=auth.uid() and active and role='manager';
  if v_actor is null then raise exception 'Management access required' using errcode='42501'; end if;
  select id into v_target from public.profiles where agent_key=p_agent_key and active;
  if v_target is null then raise exception 'Choose an active staff member' using errcode='22023'; end if;
  insert into public.site_visit_duty_managers(profile_id,assigned_by,active)
    values(v_target,v_actor,p_active)
    on conflict(profile_id) do update set active=excluded.active,assigned_by=v_actor,assigned_at=now();
end;
$$;
revoke all on function public.site_visit_set_duty_manager(text,boolean) from public,anon;
grant execute on function public.site_visit_set_duty_manager(text,boolean) to authenticated;

create or replace function public.site_visit_assign_duty(p_agent_key text,p_duty_date date,p_site text,p_note text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; v_person public.profiles%rowtype; v_id uuid;
begin
  select id into v_actor from public.profiles where id=auth.uid() and active and role='manager';
  if v_actor is null then raise exception 'Management access required' using errcode='42501'; end if;
  if p_duty_date is null or p_duty_date < current_date or length(btrim(coalesce(p_site,''))) not between 2 and 120
    or length(coalesce(p_note,'')) > 1000 then
    raise exception 'Enter a future date, site and a brief note' using errcode='22023'; end if;
  select p.* into v_person from public.profiles p join public.site_visit_duty_managers m on m.profile_id=p.id
    where p.agent_key=p_agent_key and p.active and m.active;
  if v_person.id is null then raise exception 'Choose an active Site Visit manager' using errcode='22023'; end if;
  insert into public.site_visit_manager_duties(duty_date,site,manager_id,manager_key,manager_name,note,created_by)
    values(p_duty_date,btrim(p_site),v_person.id,v_person.agent_key,v_person.name,btrim(coalesce(p_note,'')),v_actor)
    returning id into v_id;
  insert into public.site_visit_duty_events(duty_id,actor_id,event_type,note)
    values(v_id,v_actor,'assigned',btrim(coalesce(p_note,'')));
  return v_id;
end;
$$;
revoke all on function public.site_visit_assign_duty(text,date,text,text) from public,anon;
grant execute on function public.site_visit_assign_duty(text,date,text,text) to authenticated;

create or replace function public.site_visit_submit_duty(p_duty_id uuid,p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_duty public.site_visit_manager_duties%rowtype;
begin
  select * into v_duty from public.site_visit_manager_duties where id=p_duty_id for update;
  if v_duty.id is null or v_duty.manager_id<>auth.uid() then raise exception 'Your duty was not found' using errcode='42501'; end if;
  if v_duty.status<>'scheduled' or v_duty.duty_date>current_date or length(btrim(coalesce(p_note,'')))<10 then
    raise exception 'Complete the duty before submitting a brief account' using errcode='22023'; end if;
  update public.site_visit_manager_duties set status='submitted',completion_note=btrim(p_note),
    submitted_at=now(),updated_at=now(),revision=revision+1 where id=p_duty_id;
  insert into public.site_visit_duty_events(duty_id,actor_id,event_type,note)
    values(p_duty_id,auth.uid(),'submitted',btrim(p_note));
end;
$$;
revoke all on function public.site_visit_submit_duty(uuid,text) from public,anon;
grant execute on function public.site_visit_submit_duty(uuid,text) to authenticated;

create or replace function public.site_visit_review_duty(p_duty_id uuid,p_complete boolean,p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; v_duty public.site_visit_manager_duties%rowtype;
begin
  select id into v_actor from public.profiles where id=auth.uid() and active and role='manager';
  if v_actor is null then raise exception 'Management access required' using errcode='42501'; end if;
  if p_complete is null then raise exception 'Choose approve or return' using errcode='22023'; end if;
  if length(btrim(coalesce(p_note,'')))<5 then raise exception 'Give a review reason' using errcode='22023'; end if;
  select * into v_duty from public.site_visit_manager_duties where id=p_duty_id for update;
  if v_duty.id is null or v_duty.status<>'submitted' then raise exception 'Only a submitted duty can be reviewed' using errcode='22023'; end if;
  if p_complete and not exists(select 1 from public.site_visits v where v.visit_date=v_duty.duty_date
    and v.deleted_at is null and v.attended is true) then
    raise exception 'Confirm at least one attended visit on this date before verifying duty' using errcode='23514'; end if;
  update public.site_visit_manager_duties set status=case when p_complete then 'completed' else 'scheduled' end,
    reviewed_by=case when p_complete then v_actor else null end,
    reviewed_at=case when p_complete then now() else null end,
    submitted_at=case when p_complete then submitted_at else null end,
    completion_note=case when p_complete then completion_note else null end,
    updated_at=now(),revision=revision+1 where id=p_duty_id;
  insert into public.site_visit_duty_events(duty_id,actor_id,event_type,note)
    values(p_duty_id,v_actor,case when p_complete then 'verified' else 'returned' end,btrim(p_note));
end;
$$;
revoke all on function public.site_visit_review_duty(uuid,boolean,text) from public,anon;
grant execute on function public.site_visit_review_duty(uuid,boolean,text) to authenticated;

create or replace function public.site_visit_cancel_duty(p_duty_id uuid,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; v_duty public.site_visit_manager_duties%rowtype;
begin
  select id into v_actor from public.profiles where id=auth.uid() and active and role='manager';
  if v_actor is null then raise exception 'Management access required' using errcode='42501'; end if;
  if length(btrim(coalesce(p_reason,'')))<5 then raise exception 'Give a cancellation reason' using errcode='22023'; end if;
  select * into v_duty from public.site_visit_manager_duties where id=p_duty_id for update;
  if v_duty.id is null or v_duty.status not in ('scheduled','submitted') then
    raise exception 'This duty cannot be cancelled' using errcode='22023'; end if;
  update public.site_visit_manager_duties set status='cancelled',note=btrim(p_reason),
    updated_at=now(),revision=revision+1 where id=p_duty_id;
  insert into public.site_visit_duty_events(duty_id,actor_id,event_type,note)
    values(p_duty_id,v_actor,'cancelled',btrim(p_reason));
end;
$$;
revoke all on function public.site_visit_cancel_duty(uuid,text) from public,anon;
grant execute on function public.site_visit_cancel_duty(uuid,text) to authenticated;

