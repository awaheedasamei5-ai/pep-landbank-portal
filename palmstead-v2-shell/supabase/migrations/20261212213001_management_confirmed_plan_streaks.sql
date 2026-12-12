-- Management oversight reads plan receipts only; no task/leave details or scoring.
begin;
create function workday_private.staff_confirmed_plan_days(
  p_staff uuid, p_key text, p_now timestamptz, p_start date
)
returns table(day date,state text,submitted_at timestamptz,task_count integer)
language sql stable set search_path=pg_catalog set row_security=off as $$
    select d.day,
      case
        when extract(isodow from d.day)>5
          or exists(select from public.leave_holidays h where h.holiday_date=d.day)
          or exists(select from public.leave_requests l where l.agent_key=p_key and l.status='approved'
             and jsonb_typeof(l.dates)='array' and l.dates ? to_char(d.day,'YYYY-MM-DD'))
          or exists(select from public.site_visit_comp_leave_requests l where l.manager_id=p_staff and l.leave_date=d.day
              and l.status='approved' and l.decided_at<=p_now) then 'excused'
        when exists(select from public.ghana_holiday_evidence h where h.observed_date=d.day and h.state in ('staged','review'))
          then 'unconfirmed'
        when r.staff_id is not null then 'confirmed'
        else 'unconfirmed'
      end as state, r.submitted_at, r.task_count::integer
    from generate_series(0,(p_now at time zone 'Africa/Accra')::date-p_start) as n(i)
    cross join lateral (select p_start+n.i as day) d
    left join workday_private.staff_plan_receipt r
      on r.staff_id=p_staff and r.work_day=d.day and r.submitted_at<=p_now
$$;
revoke all on function workday_private.staff_confirmed_plan_days(uuid,text,timestamptz,date)
  from public,anon,authenticated,service_role;

create function workday_private.staff_confirmed_plan_summary(p_staff uuid,p_key text,p_now timestamptz)
returns jsonb language plpgsql stable set search_path=pg_catalog set row_security=off as $$
declare
  v_today date:=(p_now at time zone 'Africa/Accra')::date;
  v_start date:=greatest(date '2026-12-12', v_today-59);
  v_last date;
  v_from date;
  v_boundary date;
  v_count integer;
begin
  with days as materialized (
    select day,state from workday_private.staff_confirmed_plan_days(p_staff,p_key,p_now,v_start)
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
revoke all on function workday_private.staff_confirmed_plan_summary(uuid,text,timestamptz)
  from public,anon,authenticated,service_role;

create or replace function workday_private.staff_confirmed_plan_streak(p_now timestamptz)
returns jsonb language plpgsql stable set search_path=pg_catalog set row_security=off as $$
declare
  v_actor uuid:=auth.uid();
  v_key text;
begin
  select p.agent_key into v_key from public.profiles p
  where p.id=v_actor and p.active is true and p.role='agent';
  if v_key is null or btrim(v_key)='' or public.has_permission('operations.todos.view') is distinct from true
     or (select count(*) from public.profiles p where p.agent_key=v_key)<>1 then
    raise exception 'Active Staff with Operations access required' using errcode='42501';
  end if;

  return workday_private.staff_confirmed_plan_summary(v_actor,v_key,p_now);
end
$$;
revoke all on function workday_private.staff_confirmed_plan_streak(timestamptz) from public,anon,authenticated,service_role;

create function public.read_management_confirmed_plan_streaks()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog set row_security=off as $$
declare
  v_now timestamptz:=statement_timestamp();
  v_today date:=(v_now at time zone 'Africa/Accra')::date;
  v_start date:=greatest(date '2026-12-12',v_today-59);
  v_recent date:=greatest(v_start,v_today-6);
  v_staff jsonb;
  v_receipts jsonb;
begin
  if auth.uid() is null or not exists(select 1 from public.profiles p
    where p.id=auth.uid() and p.active is true and p.role='manager') then
    raise exception 'Active Management access required' using errcode='42501';
  end if;

  with roster as materialized (
    select p.id,p.agent_key,coalesce(nullif(btrim(p.name),''),'Staff member') as name
    from public.profiles p
    where p.active is true and p.role='agent' and nullif(btrim(p.agent_key),'') is not null
      and (select count(*) from public.profiles p2 where p2.agent_key=p.agent_key)=1
      -- Match the active Staff permission's current override and role defaults.
      and exists(select from public.permissions k where k.key='operations.todos.view')
      and (case when exists(select from public.staff_permission_overrides o
            where o.staff_key=p.agent_key and o.permission_key='operations.todos.view')
           then exists(select from public.staff_permission_overrides o
            where o.staff_key=p.agent_key and o.permission_key='operations.todos.view' and o.granted is true)
           else exists(select from public.role_permissions r
            where r.role='agent' and r.permission_key='operations.todos.view') end)
  )
  select
    (select jsonb_agg(jsonb_build_object('staff_id',p.id,'name',p.name,
      'run_count',s.streak->'run_count','run_start',s.streak->'run_start','last_confirmed',s.streak->'last_confirmed') order by lower(p.name),p.id)
      from roster p cross join lateral
         (select workday_private.staff_confirmed_plan_summary(p.id,p.agent_key,v_now) as streak) s),
    (select jsonb_agg(jsonb_build_object('staff_id',p.id,'work_day',d.day,
          'submitted_at',d.submitted_at,'task_count',d.task_count) order by d.day desc,d.submitted_at desc,p.id)
      from roster p cross join lateral workday_private.staff_confirmed_plan_days(p.id,p.agent_key,v_now,v_recent) d
      where d.state='confirmed')
    into v_staff,v_receipts;
  return jsonb_build_object('day',v_today,'window_start',v_start,'recent_start',v_recent,
    'staff',coalesce(v_staff,'[]'::jsonb),'submissions',coalesce(v_receipts,'[]'::jsonb));
end
$$;
revoke all on function public.read_management_confirmed_plan_streaks()
  from public,anon,authenticated,service_role;
grant execute on function public.read_management_confirmed_plan_streaks() to authenticated;
commit;
