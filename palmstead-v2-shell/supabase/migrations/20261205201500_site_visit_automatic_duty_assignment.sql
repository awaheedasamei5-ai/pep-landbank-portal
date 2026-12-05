-- Run only with the coordinated confirmed-booking UI and roster queue present.
-- Installing does not assign any historical outing or send a message.
alter table public.site_visit_manager_duties alter column created_by drop not null;
alter table public.site_visit_manager_duties add column assignment_source text not null default 'manual'
  check (assignment_source in ('manual','automatic'));
alter table public.site_visit_manager_duties
  add constraint site_visit_duty_actor_provenance check ((created_by is not null)=(assignment_source='manual'));
alter table public.site_visit_duty_events alter column actor_id drop not null;
alter table public.site_visit_duty_events add constraint site_visit_system_duty_event_kind
  check (actor_id is not null or event_type in ('assigned','cancelled'));

create table public.site_visit_automatic_duty_slots (
  duty_id uuid primary key references public.site_visit_manager_duties(id),
  duty_date date not null,
  site_key text not null,
  slot_time time not null,
  released_at timestamptz
);
create unique index site_visit_one_automatic_live_duty_per_slot
  on public.site_visit_automatic_duty_slots(duty_date,site_key,slot_time) where released_at is null;
alter table public.site_visit_automatic_duty_slots enable row level security;
revoke all on public.site_visit_automatic_duty_slots from public,anon,authenticated;

create table public.site_visit_auto_duty_notice_queue (
  duty_id uuid not null references public.site_visit_manager_duties(id),
  recipient_id uuid not null references public.profiles(id),
  notice_kind text not null check (notice_kind in ('assigned','cancelled')),
  created_at timestamptz not null default now(),
  primary key(duty_id,notice_kind)
);
alter table public.site_visit_auto_duty_notice_queue enable row level security;
revoke all on public.site_visit_auto_duty_notice_queue from public,anon,authenticated;

create function public.site_visit_lock_regular_leave_roster_actor()
returns trigger language plpgsql security definer set search_path='' as $$
declare actor uuid;
begin
  select p.id into actor from public.profiles p where p.agent_key=new.agent_key;
  if actor is not null then perform pg_advisory_xact_lock(hashtextextended(actor::text,0)); end if;
  return new;
end;
$$;
revoke all on function public.site_visit_lock_regular_leave_roster_actor() from public,anon,authenticated;
-- Alphabetical trigger order places the lock before existing leave guards.
create trigger aaa_site_visit_regular_leave_roster_lock before insert or update on public.leave_requests
  for each row execute function public.site_visit_lock_regular_leave_roster_actor();

create function public.site_visit_auto_assign_confirmed_slot(p_date date,p_site text,p_time time)
returns uuid language plpgsql security definer set search_path='' as $$
declare current_duty uuid; person public.profiles%rowtype; display_site text; week_start date;
begin
  if p_date is null or p_date < (now() at time zone 'Africa/Accra')::date
    or p_date > (now() at time zone 'Africa/Accra')::date+366 then return null; end if;
  perform pg_advisory_xact_lock(hashtext('palmstead-site-visit-auto-roster'),0);
  perform 1 from public.site_visit_roster_slot_queue q
    where q.duty_date=p_date and q.site_key=p_site and q.slot_time=p_time for update;
  if not found then return null; end if;

  select a.duty_id into current_duty from public.site_visit_automatic_duty_slots a
    where a.duty_date=p_date and a.site_key=p_site and a.slot_time=p_time and a.released_at is null for update;
  if not public.site_visit_roster_slot_is_confirmed(p_date,p_site,p_time) then
    -- Only unstarted automatic work can be withdrawn. Do not change the
    -- company's report evidence or any human-authored assignment.
    if current_duty is not null then
      update public.site_visit_manager_duties set status='cancelled',updated_at=now(),revision=revision+1,
        note='Booking confirmation was removed.'
        where id=current_duty and status='scheduled' returning manager_id into person.id;
      if found then
        update public.site_visit_automatic_duty_slots set released_at=now() where duty_id=current_duty;
        insert into public.site_visit_duty_events(duty_id,actor_id,event_type,note)
          values(current_duty,null,'cancelled','Confirmation removed; duty turn not consumed.');
        insert into public.site_visit_auto_duty_notice_queue(duty_id,recipient_id,notice_kind)
          values(current_duty,person.id,'cancelled') on conflict do nothing;
      end if;
    end if;
    return null;
  end if;
  if current_duty is not null then
    if exists(select 1 from public.site_visit_manager_duties d where d.id=current_duty and d.status='cancelled') then return null; end if;
    return current_duty;
  end if;
  -- Manual duties lack a timestamp and must not be silently duplicated.
  if exists(select 1 from public.site_visit_manager_duties d where d.duty_date=p_date
      and d.assignment_source='manual' and d.status<>'cancelled'
      and public.site_visit_roster_site(d.site)=p_site) then return null; end if;

  week_start := p_date-(extract(isodow from p_date)::integer-1);
  select p.* into person from public.profiles p
    join public.site_visit_duty_managers r on r.profile_id=p.id
    where p.active and r.active
      and not exists(select 1 from public.site_visit_manager_duties d
        where d.manager_id=p.id and d.duty_date=p_date and d.status<>'cancelled'
        and not (d.assignment_source='automatic' and d.status='scheduled' and exists (
          select 1 from public.site_visit_automatic_duty_slots a where a.duty_id=d.id
            and not public.site_visit_roster_slot_is_confirmed(a.duty_date,a.site_key,a.slot_time))))
      and not exists(select 1 from public.leave_requests l where l.agent_key=p.agent_key
        and l.status in ('planned','pending','approved','rescheduled') and l.dates ? p_date::text)
      and not exists(select 1 from public.site_visit_comp_leave_requests l where l.manager_id=p.id
        and l.status in ('pending','approved') and l.leave_date=p_date)
    order by
      exists(select 1 from public.site_visit_manager_duties d
        left join public.site_visit_automatic_duty_slots a on a.duty_id=d.id
        where d.manager_id=p.id and d.duty_date between week_start and week_start+6
          and d.status<>'cancelled'
          and (a.duty_id is null or d.status<>'scheduled' or
            public.site_visit_roster_slot_is_confirmed(a.duty_date,a.site_key,a.slot_time))) desc,
      (select count(distinct d.duty_date) from public.site_visit_manager_duties d
        left join public.site_visit_automatic_duty_slots a on a.duty_id=d.id
        where d.manager_id=p.id and (
          d.status='completed' or (d.status in ('scheduled','submitted') and
            d.duty_date >= (now() at time zone 'Africa/Accra')::date and
            (a.duty_id is null or public.site_visit_roster_slot_is_confirmed(a.duty_date,a.site_key,a.slot_time))))),
      (select max(d.duty_date) from public.site_visit_manager_duties d
        where d.manager_id=p.id and d.status='completed') nulls first,
      p.id
    limit 1;
  if person.id is null then return null; end if;

  -- Coordinate with leave reservations for the selected employee; if the
  -- eligible pool changed concurrently, a later reconcile can retry safely.
  perform pg_advisory_xact_lock(hashtextextended(person.id::text,0));
  if not exists(select 1 from public.site_visit_duty_managers r join public.profiles p on p.id=r.profile_id
      where r.profile_id=person.id and r.active and p.active)
    or exists(select 1 from public.site_visit_manager_duties d where d.manager_id=person.id
      and d.duty_date=p_date and d.status<>'cancelled')
    or exists(select 1 from public.leave_requests l where l.agent_key=person.agent_key and
      l.status in ('planned','pending','approved','rescheduled') and l.dates ? p_date::text)
    or exists(select 1 from public.site_visit_comp_leave_requests l where l.manager_id=person.id
      and l.status in ('pending','approved') and l.leave_date=p_date) then return null;
  end if;
  select s.site into display_site from public.site_visit_roster_booking_marks m
    join public.site_visits s on s.id=m.visit_id
    where m.invalidated_at is null and m.duty_date=p_date and m.site_key=p_site and m.slot_time=p_time
      and s.deleted_at is null and s.visit_date=p_date
      and public.site_visit_roster_site(s.site)=p_site
      and public.site_visit_roster_time(s.visit_time::text)=p_time
    order by m.visit_id limit 1;
  if display_site is null or not public.site_visit_roster_slot_is_confirmed(p_date,p_site,p_time) then return null; end if;
  insert into public.site_visit_manager_duties(duty_date,site,manager_id,manager_key,manager_name,created_by,assignment_source)
    values(p_date,btrim(display_site),person.id,person.agent_key,person.name,null,'automatic') returning id into current_duty;
  insert into public.site_visit_automatic_duty_slots(duty_id,duty_date,site_key,slot_time)
    values(current_duty,p_date,p_site,p_time);
  insert into public.site_visit_duty_events(duty_id,actor_id,event_type,note)
    values(current_duty,null,'assigned','Automatically assigned from a confirmed outing.');
  insert into public.site_visit_auto_duty_notice_queue(duty_id,recipient_id,notice_kind)
    values(current_duty,person.id,'assigned') on conflict do nothing;
  return current_duty;
end;
$$;
revoke all on function public.site_visit_auto_assign_confirmed_slot(date,text,time) from public,anon,authenticated;
grant execute on function public.site_visit_auto_assign_confirmed_slot(date,text,time) to service_role;

create function public.site_visit_confirm_and_roster_booking(p_visit_id uuid,p_duty_date date,p_site text,p_slot_time text)
returns uuid language plpgsql security definer set search_path='' as $$
declare members uuid[]; visit_id uuid; target_site text; target_time time;
begin
  if not public.site_visit_comp_is_management() then
    raise exception 'Management access required.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('palmstead-site-visit-auto-roster'),0);
  target_site:=public.site_visit_roster_site(p_site);
  target_time:=public.site_visit_roster_time(p_slot_time);
  -- Lock every currently booked member of this exact outing in stable order
  -- before touching the slot queue. A later booking requires a fresh confirmed
  -- snapshot; it cannot silently become part of the attendance evidence.
  select array_agg(m.id order by m.id) into members from (
    select v.id from public.site_visits v
      where v.visit_date=p_duty_date and public.site_visit_roster_booking_open(v.deleted_at,v.status)
        and public.site_visit_roster_site(v.site)=target_site and public.site_visit_roster_time(v.visit_time)=target_time
      order by v.id for update of v
  ) m;
  if members is null or not (p_visit_id=any(members)) then
    raise exception 'This booked slot changed. Refresh and confirm the updated outing.' using errcode='23514';
  end if;
  foreach visit_id in array members loop
    perform public.site_visit_confirm_roster_booking(visit_id,p_duty_date,p_site,p_slot_time);
  end loop;
  return public.site_visit_auto_assign_confirmed_slot(p_duty_date,target_site,target_time);
end;
$$;
revoke all on function public.site_visit_confirm_and_roster_booking(uuid,date,text,text) from public,anon;
grant execute on function public.site_visit_confirm_and_roster_booking(uuid,date,text,text) to authenticated;
revoke all on function public.site_visit_confirm_roster_booking(uuid,date,text,text) from public,anon,authenticated;

create or replace function public.list_site_visit_roster_confirmation_candidates(p_from date,p_through date)
returns table(visit_id uuid,duty_date date,site text,slot_time text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.active and p.role='manager') then
    raise exception 'Active Management access required.' using errcode='42501';
  end if;
  if p_from is null or p_through is null or p_through<p_from or p_through-p_from>365 then
    raise exception 'Choose an inclusive range of no more than 366 days.' using errcode='22023';
  end if;
  return query
    select distinct on (v.visit_date,x.site,x.slot_time) v.id,v.visit_date,x.site,to_char(x.slot_time,'HH24:MI')
    from public.site_visits v
    cross join lateral (select public.site_visit_roster_site(v.site) as site,public.site_visit_roster_time(v.visit_time) as slot_time) x
    where v.visit_date between greatest(p_from,(now() at time zone 'Africa/Accra')::date) and p_through
      and public.site_visit_roster_booking_open(v.deleted_at,v.status) and x.site is not null and x.slot_time is not null
      and not exists(select 1 from public.site_visit_roster_booking_marks m where m.visit_id=v.id
        and m.invalidated_at is null and m.duty_date=v.visit_date and m.site_key=x.site and m.slot_time=x.slot_time)
    order by v.visit_date,x.site,x.slot_time,v.id;
end;
$$;

-- Public portal feed never includes client fields/IDs. Live matched marks
-- are read directly so a missing schedule runner cannot display a cancelled
-- booking as confirmed. Manual time is NULL, never guessed from bookings.
create or replace function public.list_site_visit_roster_preview(p_from date,p_through date)
returns table(duty_date date,site text,slot_time text,manager_name text,status text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.site_visit_duty_is_manager() then
    raise exception 'Active Site Visit roster access required.' using errcode='42501';
  end if;
  if p_from is null or p_through is null or p_through<p_from or p_through-p_from>365 then
    raise exception 'Choose an inclusive range of no more than 366 days.' using errcode='22023';
  end if;
  return query
    select x.day,x.display_site,x.time_label,x.assignee,x.roster_status
    from (
      select slot.day,coalesce(d.site,slot.site_key) as display_site,to_char(slot.tm,'HH24:MI') as time_label,
        case when d.status<>'cancelled' then d.manager_name else null end as assignee,
        case when d.status<>'cancelled' then 'assigned'
             when d.status='cancelled' or exists(select 1 from public.site_visit_manager_duties m where
               m.duty_date=slot.day and m.assignment_source='manual' and m.status<>'cancelled'
               and public.site_visit_roster_site(m.site)=slot.site_key)
             then 'needs_review' else 'confirmed' end as roster_status
      from (select distinct m.duty_date as day,m.site_key,m.slot_time as tm
        from public.site_visit_roster_booking_marks m
        where m.duty_date between p_from and p_through and m.invalidated_at is null
          and public.site_visit_roster_slot_is_confirmed(m.duty_date,m.site_key,m.slot_time)) slot
      left join public.site_visit_automatic_duty_slots a on a.duty_date=slot.day
        and a.site_key=slot.site_key and a.slot_time=slot.tm and a.released_at is null
      left join public.site_visit_manager_duties d on d.id=a.duty_id
      union all
      select d.duty_date,d.site,null::text,d.manager_name,'manual'::text
      from public.site_visit_manager_duties d
      where d.duty_date between p_from and p_through and d.status<>'cancelled' and d.assignment_source='manual'
    ) x order by x.day,x.time_label nulls last,x.display_site,x.assignee;
end;
$$;
revoke all on function public.list_site_visit_roster_preview(date,date) from public,anon;
grant execute on function public.list_site_visit_roster_preview(date,date) to authenticated;

-- Explicit service entry point; no scheduler is installed here. Later
-- booking changes mark slots dirty. Bound each pass and route all writes
-- through the allocator so canceled future work cannot consume turns.
alter table public.site_visit_roster_slot_queue add column next_assignment_attempt_at timestamptz;
revoke all on function public.reconcile_site_visit_roster_slots(integer) from service_role;

create function public.site_visit_apply_roster_changes(p_limit integer default 20)
returns integer language plpgsql security definer set search_path='' as $$
declare keys record; processed integer:=0; assigned_duty uuid; slot_state text;
begin
  perform pg_advisory_xact_lock(hashtext('palmstead-site-visit-auto-roster'),0);
  for keys in select q.duty_date,q.site_key,q.slot_time,q.revision
    from public.site_visit_roster_slot_queue q
    where q.revision<>q.processed_revision and
      (q.next_assignment_attempt_at is null or q.next_assignment_attempt_at <= now() or q.changed_at > q.next_assignment_attempt_at-interval '15 minutes')
    order by q.processed_revision>0,q.changed_at,q.duty_date,q.slot_time,q.site_key
    limit greatest(1,least(coalesce(p_limit,20),50)) for update skip locked
  loop
    assigned_duty:=public.site_visit_auto_assign_confirmed_slot(keys.duty_date,keys.site_key,keys.slot_time);
    slot_state:=case when public.site_visit_roster_slot_is_confirmed(keys.duty_date,keys.site_key,keys.slot_time)
      then 'confirmed' else 'not_confirmed' end;
    insert into public.site_visit_roster_slot_state(duty_date,site_key,slot_time,revision,state)
      values(keys.duty_date,keys.site_key,keys.slot_time,keys.revision,slot_state)
      on conflict(duty_date,site_key,slot_time) do update set
        revision=excluded.revision,state=excluded.state,reconciled_at=clock_timestamp();
    update public.site_visit_roster_slot_queue q
      set processed_revision=case when slot_state='confirmed' and assigned_duty is null
          and keys.duty_date >= (now() at time zone 'Africa/Accra')::date
        then q.processed_revision else keys.revision end,
        next_assignment_attempt_at=case when slot_state='confirmed' and assigned_duty is null
          and keys.duty_date >= (now() at time zone 'Africa/Accra')::date
        then clock_timestamp()+interval '15 minutes' else null end
      where (q.duty_date,q.site_key,q.slot_time)=(keys.duty_date,keys.site_key,keys.slot_time);
    processed:=processed+1;
  end loop;
  return processed;
end;
$$;
revoke all on function public.site_visit_apply_roster_changes(integer) from public,anon,authenticated;
grant execute on function public.site_visit_apply_roster_changes(integer) to service_role;

alter table public.site_visit_auto_duty_notice_queue
  add column status text not null default 'pending'
    check(status in ('pending','sending','accepted','failed','uncertain','cancelled')),
  add column claimed_at timestamptz,
  add column provider_reference text;
grant select on public.site_visit_auto_duty_notice_queue to service_role;
grant update(status,provider_reference) on public.site_visit_auto_duty_notice_queue to service_role;

create function public.site_visit_claim_auto_duty_notices(p_limit integer default 4)
returns table(duty_id uuid,recipient_id uuid,notice_kind text,duty_date date,slot_time text)
language plpgsql security definer set search_path='' as $$
begin
  update public.site_visit_auto_duty_notice_queue q set status='uncertain'
    where q.status='sending' and q.claimed_at < now()-interval '10 minutes';
  update public.site_visit_auto_duty_notice_queue q set status='cancelled'
    from public.site_visit_manager_duties d,public.site_visit_automatic_duty_slots a,public.profiles p
    where q.status='pending' and q.duty_id=d.id and a.duty_id=d.id and p.id=q.recipient_id
      and (not p.active or p.id<>d.manager_id
        or (q.notice_kind='assigned' and (d.status<>'scheduled'
          or (a.duty_date+a.slot_time)<=(now() at time zone 'Africa/Accra')
          or not public.site_visit_roster_slot_is_confirmed(a.duty_date,a.site_key,a.slot_time))));
  update public.site_visit_auto_duty_notice_queue q set status='cancelled'
    from public.site_visit_auto_duty_notice_queue original
    where q.status='pending' and q.notice_kind='cancelled' and original.duty_id=q.duty_id
      and original.notice_kind='assigned' and original.status in ('failed','cancelled');

  return query with selected as (
    select q.duty_id,q.notice_kind,a.duty_date,a.slot_time
    from public.site_visit_auto_duty_notice_queue q join public.site_visit_automatic_duty_slots a on a.duty_id=q.duty_id
    where q.status='pending' and (
      q.notice_kind='assigned' or exists(select 1 from public.site_visit_auto_duty_notice_queue original
        where original.duty_id=q.duty_id and original.notice_kind='assigned' and original.status='accepted'))
    order by q.created_at,q.duty_id,q.notice_kind limit greatest(1,least(coalesce(p_limit,4),4))
    for update of q skip locked
  )
  update public.site_visit_auto_duty_notice_queue q set status='sending',claimed_at=now()
  from selected s where q.duty_id=s.duty_id and q.notice_kind=s.notice_kind
  returning q.duty_id,q.recipient_id,q.notice_kind,s.duty_date,to_char(s.slot_time,'HH24:MI');
end;
$$;
revoke all on function public.site_visit_claim_auto_duty_notices(integer) from public,anon,authenticated;
grant execute on function public.site_visit_claim_auto_duty_notices(integer) to service_role;
