-- A transfer replaces responsibility for one already-confirmed outing, not the
-- booking. Keep the old assignment and the reason for Management audit.
create table public.site_visit_duty_handovers (
  old_duty_id uuid primary key references public.site_visit_manager_duties(id),
  new_duty_id uuid not null unique references public.site_visit_manager_duties(id),
  actor_id uuid not null references public.profiles(id),
  reason text not null check (length(reason) between 5 and 500),
  created_at timestamptz not null default now(),
  check (old_duty_id <> new_duty_id)
);
alter table public.site_visit_duty_handovers enable row level security;
revoke all on public.site_visit_duty_handovers from public,anon,authenticated;
grant select on public.site_visit_duty_handovers to authenticated;
create policy site_visit_handover_management_read on public.site_visit_duty_handovers
  for select to authenticated using (public.site_visit_comp_is_management());

-- Private predicate used by both the picker and the committed transaction.
create function public.site_visit_handover_eligible(p_manager uuid,p_date date)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.profiles p join public.site_visit_duty_managers m on m.profile_id=p.id
    where p.id=p_manager and p.active and m.active
    and not exists(select 1 from public.site_visit_manager_duties d
      where d.manager_id=p.id and d.duty_date=p_date and d.status<>'cancelled')
    and not exists(select 1 from public.leave_requests l where l.agent_key=p.agent_key
      and l.status in ('planned','pending','approved','rescheduled') and l.dates ? p_date::text)
    and not exists(select 1 from public.site_visit_comp_leave_requests l where l.manager_id=p.id
      and l.status in ('pending','approved') and l.leave_date=p_date)
  );
$$;
revoke all on function public.site_visit_handover_eligible(uuid,date) from public,anon,authenticated;

create function public.site_visit_handover_is_open(p_duty uuid,p_date date,p_site text,p_time time)
returns boolean language sql stable security definer set search_path='' as $$
  select (p_date+p_time)>(statement_timestamp() at time zone 'Africa/Accra')
    and public.site_visit_roster_slot_is_confirmed(p_date,p_site,p_time)
    and not exists(select 1 from public.site_visit_assigned_private_reports r where r.duty_id=p_duty)
    and not exists(select 1 from public.site_visit_roster_booking_marks m join public.site_visits v on v.id=m.visit_id
      where m.invalidated_at is null and (m.duty_date,m.site_key,m.slot_time)=(p_date,p_site,p_time)
        and v.attended is not null);
$$;
revoke all on function public.site_visit_handover_is_open(uuid,date,text,time) from public,anon,authenticated;

create function public.site_visit_get_handover_options(p_date date,p_site text,p_time text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare current_duty public.site_visit_manager_duties%rowtype; site_key_normal text; start_time time;
begin
  if not public.site_visit_comp_is_management() then
    raise exception 'Management access required.' using errcode='42501';
  end if;
  site_key_normal:=public.site_visit_roster_site(p_site);
  start_time:=public.site_visit_roster_time(p_time);
  select d.* into current_duty from public.site_visit_manager_duties d
    join public.site_visit_automatic_duty_slots a on a.duty_id=d.id
    where a.released_at is null and (a.duty_date,a.site_key,a.slot_time)=(p_date,site_key_normal,start_time)
      and d.status='scheduled';
  if not found or not coalesce(public.site_visit_handover_is_open(current_duty.id,p_date,site_key_normal,start_time),false) then
    return null;
  end if;
  return jsonb_build_object('duty_id',current_duty.id,'revision',current_duty.revision,'manager_name',current_duty.manager_name,
    'options',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) order by p.name,p.id)
      from public.profiles p join public.site_visit_duty_managers m on m.profile_id=p.id
      where p.active and m.active and p.id<>current_duty.manager_id
        and public.site_visit_handover_eligible(p.id,p_date)), '[]'::jsonb));
end;
$$;
revoke all on function public.site_visit_get_handover_options(date,text,text) from public,anon;
grant execute on function public.site_visit_get_handover_options(date,text,text) to authenticated;

create function public.site_visit_handover_duty(p_duty_id uuid,p_revision integer,p_replacement uuid,p_reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); old_duty public.site_visit_manager_duties%rowtype;
  target public.site_visit_automatic_duty_slots%rowtype; replacement public.profiles%rowtype;
  new_id uuid; why text:=btrim(coalesce(p_reason,''));
begin
  if not public.site_visit_comp_is_management() then
    raise exception 'Management access required.' using errcode='42501';
  end if;
  if p_replacement is null or length(why) not between 5 and 500 then
    raise exception 'Choose a replacement and give a short reason (5 to 500 characters).' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('palmstead-site-visit-auto-roster'),0);
  select a.* into target from public.site_visit_automatic_duty_slots a where a.duty_id=p_duty_id and a.released_at is null;
  if not found then raise exception 'This assignment changed. Reopen the roster before transferring it.' using errcode='40001'; end if;
  -- Booking writes use these same rows. Match confirmation's lock order.
  perform v.id from public.site_visits v join public.site_visit_roster_booking_marks m on m.visit_id=v.id
    where m.invalidated_at is null and (m.duty_date,m.site_key,m.slot_time)=(target.duty_date,target.site_key,target.slot_time)
    order by v.id for update of v;
  select d.* into old_duty from public.site_visit_manager_duties d where d.id=p_duty_id for update;
  if old_duty.status is distinct from 'scheduled' or old_duty.revision is distinct from p_revision
    or not coalesce(public.site_visit_handover_is_open(p_duty_id,target.duty_date,target.site_key,target.slot_time),false) then
    raise exception 'This outing changed or has started. Reopen the roster before transferring it.' using errcode='40001';
  end if;
  if old_duty.manager_id=p_replacement then
    raise exception 'Choose a different Site Visit manager.' using errcode='22023';
  end if;
  -- Leave requests and the allocator share the destination employee lock.
  perform pg_advisory_xact_lock(hashtextextended(p_replacement::text,0));
  select p.* into replacement from public.profiles p join public.site_visit_duty_managers m on m.profile_id=p.id
    where p.id=p_replacement and p.active and m.active for share of p,m;
  if not found or not public.site_visit_handover_eligible(p_replacement,target.duty_date) then
    raise exception 'That manager is no longer available. Choose another replacement.' using errcode='23514';
  end if;
  if (target.duty_date+target.slot_time)<=(clock_timestamp() at time zone 'Africa/Accra') then
    raise exception 'The outing has already started. The assignment was not changed.' using errcode='40001';
  end if;
  update public.site_visit_manager_duties set status='cancelled',updated_at=now(),revision=revision+1 where id=p_duty_id;
  update public.site_visit_automatic_duty_slots set released_at=now() where duty_id=p_duty_id;
  insert into public.site_visit_manager_duties(duty_date,site,manager_id,manager_key,manager_name,created_by,assignment_source)
    values(old_duty.duty_date,old_duty.site,replacement.id,replacement.agent_key,replacement.name,null,'automatic')
    returning id into new_id;
  insert into public.site_visit_automatic_duty_slots(duty_id,duty_date,site_key,slot_time)
    values(new_id,target.duty_date,target.site_key,target.slot_time);
  insert into public.site_visit_duty_handovers(old_duty_id,new_duty_id,actor_id,reason)
    values(p_duty_id,new_id,actor,why);
  insert into public.site_visit_duty_events(duty_id,actor_id,event_type,note) values
    (p_duty_id,actor,'cancelled','Duty handed over. The outing booking remains confirmed.'),
    (new_id,actor,'assigned','Replacement duty assigned by Management for this confirmed outing.');
  insert into public.site_visit_auto_duty_notice_queue(duty_id,recipient_id,notice_kind) values
    (p_duty_id,old_duty.manager_id,'cancelled'),(new_id,replacement.id,'assigned') on conflict do nothing;
  return new_id;
end;
$$;
revoke all on function public.site_visit_handover_duty(uuid,integer,uuid,text) from public,anon;
grant execute on function public.site_visit_handover_duty(uuid,integer,uuid,text) to authenticated;

-- The legacy manual assignment must also serialize with leave and transfers.
-- Preserve its existing date-only workflow; don't double-book someone already
-- assigned to an exact confirmed slot on that day.
create or replace function public.site_visit_assign_duty(p_agent_key text,p_duty_date date,p_site text,p_note text default '')
returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid; v_person public.profiles%rowtype; v_id uuid; v_target uuid;
begin
  select id into v_actor from public.profiles where id=auth.uid() and active and role='manager';
  if v_actor is null then raise exception 'Management access required' using errcode='42501'; end if;
  if p_duty_date is null or p_duty_date < current_date or length(btrim(coalesce(p_site,''))) not between 2 and 120
    or length(coalesce(p_note,'')) > 1000 then
    raise exception 'Enter a future date, site and a brief note' using errcode='22023'; end if;
  select id into v_target from public.profiles where agent_key=p_agent_key and active;
  if v_target is null then raise exception 'Choose an active Site Visit manager' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_target::text,0));
  select p.* into v_person from public.profiles p join public.site_visit_duty_managers m on m.profile_id=p.id
    where p.id=v_target and p.active and m.active for share of p,m;
  if not found then raise exception 'Choose an active Site Visit manager' using errcode='22023'; end if;
  if exists(select 1 from public.site_visit_manager_duties d where d.manager_id=v_target and d.duty_date=p_duty_date
    and d.assignment_source='automatic' and d.status<>'cancelled') then
    raise exception 'This manager already has a confirmed duty that day.' using errcode='23514';
  end if;
  insert into public.site_visit_manager_duties(duty_date,site,manager_id,manager_key,manager_name,note,created_by)
    values(p_duty_date,btrim(p_site),v_person.id,v_person.agent_key,v_person.name,btrim(coalesce(p_note,'')),v_actor)
    returning id into v_id;
  insert into public.site_visit_duty_events(duty_id,actor_id,event_type,note)
    values(v_id,v_actor,'assigned',btrim(coalesce(p_note,'')));
  return v_id;
end;
$$;
