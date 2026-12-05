-- Booking-to-roster staging foundation. No historical backfill, scheduler,
-- staff assignment, leave write, or SMS runs as part of this migration.

create function public.site_visit_roster_site(p_site text)
returns text language sql immutable strict set search_path='' as $$
  select case when length(site_key) between 2 and 120 then site_key end
  from (select lower(btrim(regexp_replace(p_site,'[[:space:]]+',' ','g'))) as site_key) normalized;
$$;

create function public.site_visit_roster_time(p_time text)
returns time without time zone language plpgsql immutable strict set search_path='' as $$
declare value text:=lower(regexp_replace(p_time,'[[:space:]]+','','g')); parts text[];
begin
  parts:=regexp_match(value,'^(0?[1-9]|1[0-2]):([0-5][0-9])(am|pm)$');
  if parts is not null then
    return make_time((parts[1]::int % 12) + case when parts[3]='pm' then 12 else 0 end,parts[2]::int,0);
  end if;
  parts:=regexp_match(value,'^([01]?[0-9]|2[0-3]):([0-5][0-9])$');
  if parts is not null then return make_time(parts[1]::int,parts[2]::int,0); end if;
  return null;
end;
$$;

create function public.site_visit_roster_booking_open(p_deleted timestamptz,p_status text)
returns boolean language sql immutable set search_path='' as $$
  select p_deleted is null and lower(btrim(coalesce(p_status,''))) not in
    ('cancelled','canceled','rejected','declined','completed','no-show','no show');
$$;

create table public.site_visit_roster_slot_queue (
  duty_date date not null,
  site_key text not null,
  slot_time time without time zone not null,
  revision bigint not null default 1 check (revision>0),
  processed_revision bigint not null default 0 check (processed_revision between 0 and revision),
  changed_at timestamptz not null default now(),
  primary key(duty_date,site_key,slot_time)
);
create index site_visit_roster_pending_slots on public.site_visit_roster_slot_queue(duty_date,site_key,slot_time)
where processed_revision<revision;

create table public.site_visit_roster_slot_state (
  duty_date date not null,
  site_key text not null,
  slot_time time without time zone not null,
  revision bigint not null check (revision>0),
  state text not null check (state in ('confirmed','not_confirmed')),
  reconciled_at timestamptz not null default now(),
  primary key(duty_date,site_key,slot_time),
  foreign key(duty_date,site_key,slot_time) references public.site_visit_roster_slot_queue(duty_date,site_key,slot_time)
);

-- Booking UUIDs are internal. A retained invalidation also survives old-client
-- hard deletion; don't cascade away an assignment audit.
create table public.site_visit_roster_booking_marks (
  visit_id uuid primary key,
  duty_date date not null,
  site_key text not null,
  slot_time time without time zone not null,
  confirmed_by uuid not null references public.profiles(id),
  confirmed_at timestamptz not null default now(),
  invalidated_at timestamptz
);
create index site_visit_roster_live_marks on public.site_visit_roster_booking_marks(duty_date,site_key,slot_time)
where invalidated_at is null;

create table public.site_visit_roster_booking_events (
  id bigint generated always as identity primary key,
  visit_id uuid not null,
  duty_date date not null,
  site_key text not null,
  slot_time time without time zone not null,
  kind text not null check (kind in ('confirmed','invalidated')),
  actor_id uuid,
  happened_at timestamptz not null default now()
);

create table public.site_visit_roster_booking_review (
  visit_id uuid primary key,
  issue text not null check (issue in ('missing_date','unusable_site','unusable_time')),
  checked_at timestamptz not null default now()
);

alter table public.site_visit_roster_slot_queue enable row level security;
alter table public.site_visit_roster_slot_state enable row level security;
alter table public.site_visit_roster_booking_marks enable row level security;
alter table public.site_visit_roster_booking_events enable row level security;
alter table public.site_visit_roster_booking_review enable row level security;

revoke all on public.site_visit_roster_slot_queue, public.site_visit_roster_slot_state,
  public.site_visit_roster_booking_marks, public.site_visit_roster_booking_events,public.site_visit_roster_booking_review
  from public,anon,authenticated;

create function public.site_visit_roster_touch_slot(p_date date,p_site text,p_time time without time zone)
returns void language sql security definer set search_path='' as $$
  insert into public.site_visit_roster_slot_queue as q(duty_date,site_key,slot_time)
  values(p_date,p_site,p_time)
  on conflict(duty_date,site_key,slot_time) do update
    set revision=q.revision+1,changed_at=clock_timestamp();
$$;

create function public.site_visit_queue_roster_booking_change()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_id uuid;
  prior_date date; prior_site text; prior_time time; prior_open boolean:=false;
  next_date date; next_site text; next_time time; next_open boolean:=false;
  changed record; issue_code text; old_mark public.site_visit_roster_booking_marks%rowtype;
begin
  if tg_op<>'INSERT' then
    v_id:=old.id; prior_date:=old.visit_date;
    prior_site:=public.site_visit_roster_site(old.site);
    prior_time:=public.site_visit_roster_time(old.visit_time);
    prior_open:=public.site_visit_roster_booking_open(old.deleted_at,old.status);
  end if;
  if tg_op<>'DELETE' then
    v_id:=new.id; next_date:=new.visit_date;
    next_site:=public.site_visit_roster_site(new.site);
    next_time:=public.site_visit_roster_time(new.visit_time);
    next_open:=public.site_visit_roster_booking_open(new.deleted_at,new.status);
  end if;

  if tg_op='UPDATE' and
    (prior_date,prior_site,prior_time,prior_open) is not distinct from (next_date,next_site,next_time,next_open) then
    return null;
  end if;

  if next_open then
    issue_code:=case when next_date is null then 'missing_date'
      when next_site is null then 'unusable_site' when next_time is null then 'unusable_time' end;
  end if;
  if issue_code is null then
    delete from public.site_visit_roster_booking_review where visit_id=v_id;
  else
    insert into public.site_visit_roster_booking_review(visit_id,issue) values(v_id,issue_code)
      on conflict(visit_id) do update set issue=excluded.issue,checked_at=clock_timestamp();
  end if;

  -- Even if the booking later moves back, someone must confirm it again.
  update public.site_visit_roster_booking_marks m set invalidated_at=clock_timestamp()
  where m.visit_id=v_id and m.invalidated_at is null and
    (not next_open or (m.duty_date,m.site_key,m.slot_time) is distinct from (next_date,next_site,next_time))
  returning m.* into old_mark;
  if found then
    insert into public.site_visit_roster_booking_events(visit_id,duty_date,site_key,slot_time,kind,actor_id)
      values(v_id,old_mark.duty_date,old_mark.site_key,old_mark.slot_time,'invalidated',auth.uid());
  end if;

  -- Deterministic ordering for two-slot moves. No row lock on booked client
  -- records is taken by the queue consumer, avoiding the reverse lock order.
  for changed in
    select distinct v.day,v.site,v.tm from (values
      (prior_date,prior_site,prior_time,prior_open),(next_date,next_site,next_time,next_open)) v(day,site,tm,is_open)
    where v.is_open and v.day is not null and v.site is not null and v.tm is not null
    order by v.day,v.site,v.tm
  loop
    perform public.site_visit_roster_touch_slot(changed.day,changed.site,changed.tm);
  end loop;
  return null;
end;
$$;
create trigger site_visit_roster_queue_booking_change after insert or update of visit_date,site,visit_time,deleted_at,status
  or delete on public.site_visits for each row execute function public.site_visit_queue_roster_booking_change();

create function public.site_visit_roster_slot_is_confirmed(p_date date,p_site text,p_time time without time zone)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.site_visit_roster_booking_marks m join public.site_visits v on v.id=m.visit_id
    where m.duty_date=p_date and m.site_key=p_site and m.slot_time=p_time and m.invalidated_at is null
      and public.site_visit_roster_booking_open(v.deleted_at,v.status) and v.visit_date=m.duty_date
      and public.site_visit_roster_site(v.site)=m.site_key and public.site_visit_roster_time(v.visit_time)=m.slot_time
  );
$$;

create function public.site_visit_confirm_roster_booking(p_visit_id uuid,p_duty_date date,p_site text,p_slot_time text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); booking record; changed uuid;
begin
  if not exists(select 1 from public.profiles p where p.id=actor and p.active and p.role='manager') then
    raise exception 'Active Management access required.' using errcode='42501';
  end if;
  select v.visit_date as day,public.site_visit_roster_site(v.site) as site_key,
    public.site_visit_roster_time(v.visit_time) as slot_time into booking
  from public.site_visits v where v.id=p_visit_id
    and public.site_visit_roster_booking_open(v.deleted_at,v.status) for update;
  if not found or booking.day is null or booking.day<(now() at time zone 'Africa/Accra')::date
    or booking.site_key is null or booking.slot_time is null
    or (booking.day,booking.site_key,booking.slot_time) is distinct from
      (p_duty_date,public.site_visit_roster_site(p_site),public.site_visit_roster_time(p_slot_time)) then
    raise exception 'This booked slot changed or is missing its site, date or exact time. Refresh and confirm the updated slot.'
      using errcode='23514';
  end if;

  insert into public.site_visit_roster_booking_marks as m(visit_id,duty_date,site_key,slot_time,confirmed_by)
  values(p_visit_id,booking.day,booking.site_key,booking.slot_time,actor)
  on conflict(visit_id) do update set duty_date=excluded.duty_date,site_key=excluded.site_key,
    slot_time=excluded.slot_time,confirmed_by=excluded.confirmed_by,confirmed_at=clock_timestamp(),invalidated_at=null
  where m.invalidated_at is not null
  returning visit_id into changed;
  if changed is not null then
    perform public.site_visit_roster_touch_slot(booking.day,booking.site_key,booking.slot_time);
    insert into public.site_visit_roster_booking_events(visit_id,duty_date,site_key,slot_time,kind,actor_id)
      values(p_visit_id,booking.day,booking.site_key,booking.slot_time,'confirmed',actor);
  end if;
end;
$$;

create function public.reconcile_site_visit_roster_slots(p_limit integer default 100)
returns integer language plpgsql security definer set search_path='' as $$
declare candidate record; slot_state text; processed integer:=0;
begin
  if p_limit is null or p_limit < 1 or p_limit > 500 then raise exception 'Use a batch size from 1 to 500.' using errcode='22023'; end if;
  for candidate in select q.* from public.site_visit_roster_slot_queue q where q.processed_revision<q.revision
    order by q.duty_date,q.site_key,q.slot_time limit p_limit for update skip locked
  loop
    slot_state:=case when public.site_visit_roster_slot_is_confirmed(candidate.duty_date,candidate.site_key,candidate.slot_time)
      then 'confirmed' else 'not_confirmed' end;
    insert into public.site_visit_roster_slot_state as s(duty_date,site_key,slot_time,revision,state)
      values(candidate.duty_date,candidate.site_key,candidate.slot_time,candidate.revision,slot_state)
      on conflict(duty_date,site_key,slot_time) do update set
        revision=excluded.revision,state=excluded.state,reconciled_at=clock_timestamp();
    update public.site_visit_roster_slot_queue q set processed_revision=candidate.revision
      where (q.duty_date,q.site_key,q.slot_time)=(candidate.duty_date,candidate.site_key,candidate.slot_time);
    processed:=processed+1;
  end loop;
  return processed;
end;
$$;

create function public.list_site_visit_roster_confirmation_candidates(p_from date,p_through date)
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
      and not public.site_visit_roster_slot_is_confirmed(v.visit_date,x.site,x.slot_time)
    order by v.visit_date,x.site,x.slot_time,v.id;
end;
$$;

-- Public portal feed never includes client fields/IDs. Live matched marks
-- are read directly so a missing schedule runner cannot display a cancelled
-- booking as confirmed. Manual time is NULL, never guessed from bookings.
create function public.list_site_visit_roster_preview(p_from date,p_through date)
returns table(duty_date date,site text,slot_time text,manager_name text,status text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.site_visit_duty_is_manager() then
    raise exception 'Active Site Visit roster access required.' using errcode='42501';
  end if;
  if p_from is null or p_through is null or p_through<p_from or p_through-p_from>365 then
    raise exception 'Choose an inclusive range of no more than 366 days.' using errcode='22023';
  end if;
  return query select x.duty_date,x.site,x.slot_time,x.manager_name,x.status from (
    select distinct m.duty_date,m.site_key as site,to_char(m.slot_time,'HH24:MI') as slot_time,null::text as manager_name,'confirmed'::text as status
    from public.site_visit_roster_booking_marks m
    where m.duty_date between p_from and p_through and m.invalidated_at is null
      and public.site_visit_roster_slot_is_confirmed(m.duty_date,m.site_key,m.slot_time)
    union all
    select d.duty_date,d.site,null::text,d.manager_name,'manual'::text
    from public.site_visit_manager_duties d
    where d.duty_date between p_from and p_through and d.status<>'cancelled'
  ) x order by x.duty_date,x.slot_time nulls last,x.site,x.manager_name;
end;
$$;

revoke all on function public.site_visit_roster_site(text),public.site_visit_roster_time(text),
  public.site_visit_roster_booking_open(timestamptz,text),public.site_visit_roster_touch_slot(date,text,time without time zone),
  public.site_visit_queue_roster_booking_change(),public.site_visit_roster_slot_is_confirmed(date,text,time without time zone),
  public.reconcile_site_visit_roster_slots(integer),public.site_visit_confirm_roster_booking(uuid,date,text,text),
  public.list_site_visit_roster_confirmation_candidates(date,date),public.list_site_visit_roster_preview(date,date)
  from public,anon,authenticated;
grant execute on function public.reconcile_site_visit_roster_slots(integer) to service_role;
grant execute on function public.site_visit_confirm_roster_booking(uuid,date,text,text),
  public.list_site_visit_roster_confirmation_candidates(date,date),public.list_site_visit_roster_preview(date,date)
  to authenticated;
