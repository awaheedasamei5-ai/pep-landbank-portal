-- Read-only personal plan streak. Receipt history is not task completion or XP.
-- Unconfirmed workdays bound what we can verify; they do not mark a staff member missed.
begin;
create function workday_private.staff_confirmed_plan_streak(p_now timestamptz)
returns jsonb language plpgsql stable set search_path=pg_catalog set row_security=off as $$
declare
  v_actor uuid:=auth.uid();
  v_key text;
  v_today date:=(p_now at time zone 'Africa/Accra')::date;
  v_start date:=greatest(date '2026-12-12', v_today-59);
  v_last date;
  v_from date;
  v_boundary date;
  v_count integer;
begin
  select p.agent_key into v_key from public.profiles p
  where p.id=v_actor and p.active is true and p.role='agent';
  if v_key is null or btrim(v_key)='' or public.has_permission('operations.todos.view') is distinct from true
     or (select count(*) from public.profiles p where p.agent_key=v_key)<>1 then
    raise exception 'Active Staff with Operations access required' using errcode='42501';
  end if;

  with days as materialized (
    select d.day,
      case
        when extract(isodow from d.day)>5
          or exists(select from public.leave_holidays h where h.holiday_date=d.day)
          or exists(select from public.leave_requests l where l.agent_key=v_key and l.status='approved'
             and jsonb_typeof(l.dates)='array' and l.dates ? to_char(d.day,'YYYY-MM-DD'))
          or exists(select from public.site_visit_comp_leave_requests l where l.manager_id=v_actor and l.leave_date=d.day
              and l.status='approved' and l.decided_at<=p_now) then 'excused'
        when exists(select from public.ghana_holiday_evidence h where h.observed_date=d.day and h.state in ('staged','review'))
          then 'unconfirmed'
        when r.staff_id is not null then 'confirmed'
        else 'unconfirmed'
      end as state
    from generate_series(0,v_today-v_start) as n(i)
    cross join lateral (select v_start+n.i as day) d
    left join workday_private.staff_plan_receipt r
      on r.staff_id=v_actor and r.work_day=d.day and r.submitted_at<=p_now
  ), latest as (
    select max(day) filter (where state='confirmed') as day from days
  ), boundary as (
    select max(d.day) filter (where d.state='unconfirmed' and d.day<l.day) as day
    from days d cross join latest l
  )
  select l.day, b.day,
      min(d.day) filter (where d.state='confirmed' and d.day>coalesce(b.day,v_start-1)),
      count(*) filter (where d.state='confirmed' and d.day>coalesce(b.day,v_start-1))
    into v_last,v_boundary,v_from,v_count
  from latest l cross join boundary b left join days d on true group by l.day,b.day;
  return jsonb_build_object('day',v_today,'window_start',v_start,'last_confirmed',v_last,
    'run_start',v_from,'run_count',coalesce(v_count,0),'unverified_boundary',v_boundary);
end
$$;
revoke all on function workday_private.staff_confirmed_plan_streak(timestamptz) from public,anon,authenticated,service_role;
create function public.read_staff_confirmed_plan_streak()
returns jsonb language sql stable security definer set search_path=pg_catalog set row_security=off as $$
  select workday_private.staff_confirmed_plan_streak(statement_timestamp())
$$;
revoke all on function public.read_staff_confirmed_plan_streak() from public,anon,authenticated,service_role;
grant execute on function public.read_staff_confirmed_plan_streak() to authenticated;
commit;
