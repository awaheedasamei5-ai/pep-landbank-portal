begin;
-- Explain a rejected plan; do not change submission or eligibility rules.
create or replace function workday_private.staff_receipt_view(p_now timestamptz)
returns jsonb language plpgsql stable set search_path=pg_catalog set row_security=off as $$
declare
 v_actor uuid:=auth.uid();
 v_key text;
 v_day date:=(p_now at time zone 'Africa/Accra')::date;
 v_time time:=(p_now at time zone 'Africa/Accra')::time;
 v_policy workday_private.planning_deadline%rowtype;
 v_saved workday_private.staff_plan_receipt%rowtype;
 v_tasks jsonb;
 v_blockers jsonb;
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
 if v_state in ('invalid_slots','overlap') then
  -- Use exactly the same bounded, authorized task snapshot as the validation.
  with slots as (
   select t.*,case
    when t.start_at is null and t.end_at is null then 'missing_times'
    when t.start_at is null then 'missing_start'
    when t.end_at is null then 'missing_end'
    when t.end_at<=t.start_at then 'invalid_order'
    when t.start_at<time '08:00' or t.end_at>time '17:00' then 'outside_hours'
   end as issue
   from jsonb_to_recordset(v_tasks) as t(id uuid,title text,start_at time,end_at time)
  ), diagnosed as (
   select t.*,coalesce(t.issue,case when exists (
    select 1 from slots other where other.id<>t.id and other.issue is null
      and other.start_at<t.end_at and t.start_at<other.end_at
   ) then 'overlap' end) as reason
   from slots t
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'reason',reason)
   order by start_at nulls first,id),'[]'::jsonb)
   into v_blockers from diagnosed where reason is not null;
  return v_base||jsonb_build_object('status',v_state,'blockers',v_blockers);
 end if;
 if v_state<>'ready' then return v_base||jsonb_build_object('status',v_state); end if;
 return v_base||jsonb_build_object('status','ready','tasks',v_tasks,'deadline_revision',v_policy.revision,
   'revision',md5(v_tasks::text||':'||v_policy.revision::text));
end
$$;
commit;
