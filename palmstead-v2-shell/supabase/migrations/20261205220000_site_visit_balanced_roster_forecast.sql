-- Simulate occupied weeks for planning only. No booking, assignment, credit,
-- counter, queue or SMS is changed. Confirmed outings retain the real allocator.
create or replace function public.list_site_visit_roster_forecast(p_from date,p_through date)
returns table(week_start date,manager_name text,state text)
language plpgsql stable security definer set search_path='' as $$
declare local_today date:=(now() at time zone 'Africa/Accra')::date; from_day date; first_monday date; plan_start date;
begin
  if not public.site_visit_duty_is_manager() then
    raise exception 'Active Site Visit roster access required.' using errcode='42501';
  end if;
  if p_from is null or p_through is null or p_through<p_from or p_through-p_from>365 then
    raise exception 'Choose an inclusive range of no more than 366 days.' using errcode='22023';
  end if;
  from_day:=greatest(p_from,local_today);
  if from_day>p_through then return; end if;
  first_monday:=from_day-(extract(isodow from from_day)::integer-1);

  -- Start each requested view from the same current roster where possible;
  -- cap lookback to keep arbitrary API ranges bounded.
  plan_start:=greatest(local_today-(extract(isodow from local_today)::integer-1),first_monday-357);

  return query
  with recursive
  week_window as (
    select plan_start+(n.idx*7) as monday
    from generate_series(0,(p_through-plan_start)/7) as n(idx)
  ),
  -- This matches the authoritative allocator's ranking and ignores stale
  -- unstarted automatic duties. Published/started human work stays firm.
  duties as materialized (
    select d.manager_id,d.duty_date,d.status,a.duty_id is null as no_slot,
      case when a.duty_id is not null and d.status in ('scheduled','submitted')
        and d.duty_date>=plan_start
        then public.site_visit_roster_slot_is_confirmed(a.duty_date,a.site_key,a.slot_time)
        else false end as slot_confirmed
    from public.site_visit_manager_duties d
    left join public.site_visit_automatic_duty_slots a on a.duty_id=d.id and a.released_at is null
    where d.status<>'cancelled'
  ),
  firm_weeks as (
    select distinct d.duty_date-(extract(isodow from d.duty_date)::integer-1) as monday from duties d
      where d.duty_date between plan_start and p_through+6 and
        (d.no_slot or d.status<>'scheduled' or d.slot_confirmed)
    union
    select distinct m.duty_date-(extract(isodow from m.duty_date)::integer-1)
    from public.site_visit_roster_booking_marks m
    where m.duty_date between plan_start and p_through+6 and m.invalidated_at is null
      and public.site_visit_roster_slot_is_confirmed(m.duty_date,m.site_key,m.slot_time)
  ),
  rotation as (
    select d.manager_id,
      count(distinct d.duty_date) filter (where d.status='completed' or
        (d.status in ('scheduled','submitted') and d.duty_date>=local_today and (d.no_slot or d.slot_confirmed))) as duty_count,
      max(d.duty_date) filter(where d.status='completed') as last_completed_date
    from duties d group by d.manager_id
  ),
  roster as (
    select p.id,p.agent_key,p.name,coalesce(r.duty_count,0) as duty_count,r.last_completed_date
    from public.profiles p join public.site_visit_duty_managers m on m.profile_id=p.id and m.active
    left join rotation r on r.manager_id=p.id
    where p.active and nullif(btrim(p.name),'') is not null
  ),
  eligible as materialized (
    select w.monday,r.id,r.name,r.duty_count,r.last_completed_date
    from week_window w cross join roster r
    -- No trip date exists yet, so don't nominate someone with a reservation
    -- on any of the remaining days. Never create a fictitious date or duty.
    where not exists (
      select 1 from public.leave_requests l
      where l.agent_key=r.agent_key and l.status in ('planned','pending','approved','rescheduled')
        and exists (
          select 1 from generate_series(greatest(w.monday,local_today)-w.monday,6) d(offset_day)
          where l.dates ? (w.monday+d.offset_day)::text
        )
    ) and not exists (
      select 1 from public.site_visit_comp_leave_requests l where l.manager_id=r.id
        and l.status in ('pending','approved') and l.leave_date between greatest(w.monday,local_today) and w.monday+6
    )
  ),
  unbooked as (
    select w.monday,row_number() over(order by w.monday) as step
    from week_window w
    where not exists (select 1 from firm_weeks f where f.monday=w.monday)
  ),
  projection(step,monday,chosen_name,picks,last_pick) as (
    select 0::bigint,null::date,null::text,'{}'::jsonb,'{}'::jsonb
    union all
    select w.step,w.monday,c.name,
      case when c.id is null then p.picks else p.picks ||
        jsonb_build_object(c.id::text,coalesce((p.picks->>c.id::text)::int,0)+1) end,
      case when c.id is null then p.last_pick else p.last_pick || jsonb_build_object(c.id::text,w.step) end
    from projection p join unbooked w on w.step=p.step+1
    left join lateral (
      select e.id,e.name from eligible e where e.monday=w.monday
      order by e.duty_count+coalesce((p.picks->>e.id::text)::int,0),
        (p.last_pick->>e.id::text)::int nulls first,
        e.last_completed_date nulls first,e.id
      limit 1
    ) c on true
  )
  select p.monday,p.chosen_name,
    case when p.chosen_name is null then 'needs_cover'::text else 'projected'::text end
  from projection p where p.monday>=first_monday
  order by p.monday;
end;
$$;
revoke all on function public.list_site_visit_roster_forecast(date,date) from public,anon,authenticated;
grant execute on function public.list_site_visit_roster_forecast(date,date) to authenticated;
