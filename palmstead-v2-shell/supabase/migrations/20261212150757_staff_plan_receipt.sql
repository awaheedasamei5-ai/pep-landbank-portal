-- Isolated release candidate. Requires the deployed workday deadline settings.
-- This is a receipt for a submitted list, not presence, a closed day, or XP.
begin;
create table workday_private.staff_plan_receipt (
 staff_id uuid not null references public.profiles(id) on delete cascade,
 work_day date not null,
 submitted_at timestamptz not null,
 deadline_revision bigint not null references workday_private.planning_deadline(revision),
 task_count smallint not null check (task_count between 1 and 50),
 primary key(staff_id,work_day)
);
create table workday_private.staff_plan_receipt_slot (
 staff_id uuid not null,
 work_day date not null,
 task_id uuid not null,
 start_time time not null,
 end_time time not null check(end_time>start_time),
 primary key(staff_id,work_day,task_id),
 foreign key(staff_id,work_day) references workday_private.staff_plan_receipt on delete cascade
);
alter table workday_private.staff_plan_receipt enable row level security;
alter table workday_private.staff_plan_receipt_slot enable row level security;
revoke all on workday_private.staff_plan_receipt,workday_private.staff_plan_receipt_slot from public,anon,authenticated,service_role;

create function workday_private.staff_receipt_view(p_now timestamptz)
returns jsonb language plpgsql stable set search_path=pg_catalog set row_security=off as $$
declare
 v_actor uuid:=auth.uid();
 v_key text;
 v_day date:=(p_now at time zone 'Africa/Accra')::date;
 v_time time:=(p_now at time zone 'Africa/Accra')::time;
 v_policy workday_private.planning_deadline%rowtype;
 v_saved workday_private.staff_plan_receipt%rowtype;
 v_tasks jsonb;
 v_count int;
 v_invalid boolean;
 v_overlap boolean;
 v_state text;
 v_base jsonb;
begin
 select p.agent_key into v_key from public.profiles p
 where p.id=v_actor and p.active is true and p.role='agent';
 if v_key is null or btrim(v_key)='' or public.has_permission('operations.todos.view') is distinct from true
    or (select count(*) from public.profiles p where p.agent_key=v_key)<>1 then
   raise exception 'Active Staff with Operations access required' using errcode='42501';
 end if;
 v_base:=jsonb_build_object('day',v_day);
 select * into v_saved from workday_private.staff_plan_receipt r where r.staff_id=v_actor and r.work_day=v_day;
 if found then
  return v_base||jsonb_build_object('status','submitted','submitted_at',v_saved.submitted_at,'task_count',v_saved.task_count);
 end if;
 if extract(isodow from v_day)>5
   or exists(select from public.leave_holidays h where h.holiday_date=v_day)
   or exists(select from public.leave_requests r where r.agent_key=v_key and r.status='approved'
      and jsonb_typeof(r.dates)='array' and r.dates ? to_char(v_day,'YYYY-MM-DD'))
   or exists(select from public.site_visit_comp_leave_requests r where r.manager_id=v_actor and r.leave_date=v_day
     and r.status='approved' and r.decided_at<=p_now) then
   return v_base||jsonb_build_object('status','not_required');
 end if;
 if exists(select from public.ghana_holiday_evidence r where r.observed_date=v_day and r.state in ('staged','review')) then
   return v_base||jsonb_build_object('status','calendar_review');
 end if;
 select * into v_policy from workday_private.deadline_for(v_day);
 if v_policy.revision is null then return v_base||jsonb_build_object('status','cutoff_unavailable'); end if;
 v_base:=v_base||jsonb_build_object('deadline_local',to_char(v_policy.cutoff,'HH24:MI'));
 if v_time>v_policy.cutoff then return v_base||jsonb_build_object('status','after_cutoff'); end if;

 select count(*)::int,coalesce(jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,
     'start_at',t.start_time,'end_at',t.end_time,'state',t.status) order by t.start_time nulls first,t.id),'[]'::jsonb),
     coalesce(bool_or(t.start_time is null or t.end_time is null or t.end_time<=t.start_time
       or t.start_time<time '08:00' or t.end_time>time '17:00'),false),
     coalesce(bool_or(t.previous_end>t.start_time),false)
 into v_count,v_tasks,v_invalid,v_overlap
 from (select x.*,lag(x.end_time) over(order by x.start_time nulls first,x.id) previous_end
   from (select o.id,o.title,o.start_time,o.end_time,o.status from public.op_todos o
      where o.assigned_to=v_key and o.item_date=v_day and o.status in ('open','done')
      order by o.start_time nulls first,o.id limit 51) x) t;
 v_state:=case when v_count>50 then 'too_many_tasks' when v_count=0 then 'no_tasks'
   when v_invalid then 'invalid_slots' when v_overlap then 'overlap' else 'ready' end;
 if v_state<>'ready' then return v_base||jsonb_build_object('status',v_state); end if;
 return v_base||jsonb_build_object('status','ready','tasks',v_tasks,'deadline_revision',v_policy.revision,
   'revision',md5(v_tasks::text||':'||v_policy.revision::text));
end
$$;
revoke all on function workday_private.staff_receipt_view(timestamptz) from public,anon,authenticated,service_role;

create function public.preview_staff_plan_receipt()
returns jsonb language sql stable security definer set search_path=pg_catalog set row_security=off as $$
 select workday_private.staff_receipt_view(statement_timestamp()) - 'deadline_revision'
$$;

create function public.submit_staff_plan_receipt(p_day date,p_revision text)
returns jsonb language plpgsql security definer set search_path=pg_catalog set row_security=off as $$
declare v_actor uuid:=auth.uid(); v_view jsonb; v_now timestamptz;
begin
 if v_actor is null or not exists(select from public.profiles p where p.id=v_actor and p.active is true and p.role='agent')
   or public.has_permission('operations.todos.view') is distinct from true then
    raise exception 'Active Staff with Operations access required' using errcode='42501';
 end if;
 if p_day is null or not isfinite(p_day) or p_revision is null or p_revision !~ '^[a-f0-9]{32}$' then
   raise exception 'Open a current plan before submitting' using errcode='22023';
 end if;
 if not pg_try_advisory_xact_lock(hashtextextended('staff-plan-receipt:'||v_actor::text||':'||p_day::text,0)) then
   return jsonb_build_object('status','retry_busy');
 end if;
 v_now:=clock_timestamp();
 if p_day<>(v_now at time zone 'Africa/Accra')::date then return jsonb_build_object('status','stale_day'); end if;
 -- One canonical statement snapshot; the exact returned slots are stored.
 -- No row selection or timing comes from the browser, and no Operations locks or writes.
 v_view:=workday_private.staff_receipt_view(v_now);
 if v_view->>'status'<>'ready' then return v_view - 'deadline_revision'; end if;
 if v_view->>'revision' is distinct from p_revision then return jsonb_build_object('status','plan_changed'); end if;
 v_now:=clock_timestamp();
 if (v_now at time zone 'Africa/Accra')::time>(v_view->>'deadline_local')::time
    or (v_now at time zone 'Africa/Accra')::date<>p_day then return jsonb_build_object('status','after_cutoff'); end if;
 insert into workday_private.staff_plan_receipt(staff_id,work_day,submitted_at,deadline_revision,task_count)
 values(v_actor,p_day,v_now,(v_view->>'deadline_revision')::bigint,jsonb_array_length(v_view->'tasks'));
 insert into workday_private.staff_plan_receipt_slot(staff_id,work_day,task_id,start_time,end_time)
 select v_actor,p_day,t.id,t.start_at,t.end_at
 from jsonb_to_recordset(v_view->'tasks') as t(id uuid,start_at time,end_at time);
 return jsonb_build_object('status','submitted','day',p_day,'submitted_at',v_now,'task_count',jsonb_array_length(v_view->'tasks'));
end
$$;
revoke all on function public.preview_staff_plan_receipt(),public.submit_staff_plan_receipt(date,text) from public,anon,authenticated,service_role;
grant execute on function public.preview_staff_plan_receipt(),public.submit_staff_plan_receipt(date,text) to authenticated;
commit;
