-- Dormant, staff-scoped Operation Streak evidence pilot. No members, grants to raw
-- rows, retroactive awards or changes to plan submissions and Operations status logic.
begin;

create table workday_private.completion_pilot_member (
  staff_id uuid primary key references public.profiles(id) on delete cascade,
  starts_on date not null check (isfinite(starts_on))
);
create table workday_private.plan_completion_evidence (
  staff_id uuid not null,
  work_day date not null,
  task_id uuid not null,
  state text not null check (state in ('confirmed','review')),
  recorded_at timestamptz not null,
  primary key (staff_id,work_day,task_id),
  foreign key (staff_id,work_day,task_id)
    references workday_private.staff_plan_receipt_slot on delete cascade
);
alter table workday_private.completion_pilot_member enable row level security;
alter table workday_private.plan_completion_evidence enable row level security;
revoke all on workday_private.completion_pilot_member,workday_private.plan_completion_evidence
  from public,anon,authenticated,service_role;

create function workday_private.capture_plan_completion()
returns trigger language plpgsql security definer set search_path=pg_catalog set row_security=off as $$
declare
  v_staff uuid;
  v_submitted timestamptz;
  v_slot_start time;
  v_slot_end time;
  v_changed timestamptz:=clock_timestamp();
  v_state text;
begin
  -- Ignore reminder bookkeeping and other edits irrelevant to the planned work.
  if tg_op='UPDATE' and row(old.assigned_to,old.owner_key,old.item_date,old.title,old.notes,old.contact,old.start_time,
     old.end_time,old.status,old.completed_at,old.shared_group_id,old.rescheduled_to_id)
    is not distinct from row(new.assigned_to,new.owner_key,new.item_date,new.title,new.notes,new.contact,new.start_time,
     new.end_time,new.status,new.completed_at,new.shared_group_id,new.rescheduled_to_id) then return null; end if;
  if old.item_date is null or old.item_date<>(v_changed at time zone 'Africa/Accra')::date then return null; end if;
  select p.id,r.submitted_at,s.start_time,s.end_time into v_staff,v_submitted,v_slot_start,v_slot_end
  from workday_private.completion_pilot_member pilot
  join public.profiles p on p.id=pilot.staff_id and p.active is true and p.role='agent'
  join workday_private.staff_plan_receipt r on r.staff_id=p.id and r.work_day=old.item_date
  join workday_private.staff_plan_receipt_slot s on s.staff_id=r.staff_id and s.work_day=r.work_day and s.task_id=old.id
  where p.agent_key=old.assigned_to and pilot.starts_on<=old.item_date
    and (select count(*) from public.profiles u where u.agent_key=old.assigned_to)=1;
  if not found then return null; end if;

  if tg_op='DELETE' then
    v_state:='review';
  elsif row(old.assigned_to,old.owner_key,old.item_date,old.title,old.notes,old.contact,old.start_time,old.end_time,
    old.shared_group_id,old.rescheduled_to_id)
      is distinct from row(new.assigned_to,new.owner_key,new.item_date,new.title,new.notes,new.contact,new.start_time,new.end_time,
        new.shared_group_id,new.rescheduled_to_id)
    or new.start_time is distinct from v_slot_start or new.end_time is distinct from v_slot_end then
    v_state:='review';
  elsif old.status='open' and new.status='done'
    and auth.uid()=v_staff and public.has_permission('operations.todos.view') is true
    and new.completed_at>v_submitted and new.completed_at<=v_changed
    and (new.completed_at at time zone 'Africa/Accra')::time>=v_slot_start
    and (new.completed_at at time zone 'Africa/Accra')::date=old.item_date then
    v_state:='confirmed';
  elsif old.status='done' and new.status='open' and new.completed_at is null and auth.uid()=v_staff then
    -- An explicit reopen returns a previously self-confirmed task to open. An
    -- independent review marker is sticky; reverting a disputed edit cannot erase it.
    delete from workday_private.plan_completion_evidence
      where staff_id=v_staff and work_day=old.item_date and task_id=old.id and state='confirmed';
    return null;
  else
    v_state:='review';
  end if;

  insert into workday_private.plan_completion_evidence(staff_id,work_day,task_id,state,recorded_at)
    values(v_staff,old.item_date,old.id,v_state,v_changed)
  on conflict (staff_id,work_day,task_id) do update
    set state=excluded.state,recorded_at=excluded.recorded_at
    where plan_completion_evidence.state<>'review';
  return null;
end
$$;
revoke all on function workday_private.capture_plan_completion() from public,anon,authenticated,service_role;
create trigger operation_streak_plan_completion
  after update of assigned_to,owner_key,item_date,title,notes,contact,start_time,end_time,status,completed_at,shared_group_id,rescheduled_to_id
  or delete on public.op_todos
  for each row execute function workday_private.capture_plan_completion();

create function workday_private.read_plan_completion(p_now timestamptz)
returns jsonb language plpgsql stable set search_path=pg_catalog set row_security=off as $$
declare
  v_staff uuid:=auth.uid();
  v_day date:=(p_now at time zone 'Africa/Accra')::date;
  v_staff_key text;
  v_receipt workday_private.staff_plan_receipt%rowtype;
  v_day_state text;
  v_total int;
  v_confirmed int;
  v_open int;
  v_base jsonb:=jsonb_build_object('day',v_day);
begin
  select p.agent_key into v_staff_key from public.profiles p
    where p.id=v_staff and p.active is true and p.role='agent';
  if nullif(btrim(v_staff_key),'') is null
      or public.has_permission('operations.todos.view') is distinct from true
      or (select count(*) from public.profiles p where p.agent_key=v_staff_key)<>1 then
    raise exception 'Active Staff with Operations access required' using errcode='42501';
  end if;
  if not exists(select 1 from workday_private.completion_pilot_member m where m.staff_id=v_staff and m.starts_on<=v_day) then
    return v_base||jsonb_build_object('status','off');
  end if;
  select d.state into v_day_state
    from workday_private.staff_confirmed_plan_days(v_staff,v_staff_key,p_now,v_day) d;
  if v_day_state='excused' then return v_base||jsonb_build_object('status','paused'); end if;
  if exists(select 1 from public.ghana_holiday_evidence h where h.observed_date=v_day and h.state in ('staged','review')) then
    return v_base||jsonb_build_object('status','calendar_review');
  end if;
  select r.* into v_receipt from workday_private.staff_plan_receipt r
    where r.staff_id=v_staff and r.work_day=v_day and r.submitted_at<=p_now;
  if not found then return v_base||jsonb_build_object('status','no_plan'); end if;
  select count(*)::int,
    (count(*) filter (where v.same_slot and v.status='done' and v.completed_at>v_receipt.submitted_at
      and v.completed_at<=p_now and (v.completed_at at time zone 'Africa/Accra')::date=v_day
      and v.evidence='confirmed' and v.recorded_at>=v.completed_at and v.recorded_at<=p_now))::int,
    (count(*) filter (where v.same_slot and v.status='open' and v.completed_at is null and v.evidence is null))::int
  into v_total,v_confirmed,v_open
  from (
    select t.id is not null and t.assigned_to=v_staff_key and t.item_date=v_day
        and t.start_time=s.start_time and t.end_time=s.end_time as same_slot,
      t.status,t.completed_at,e.state as evidence,e.recorded_at
    from workday_private.staff_plan_receipt_slot s
    left join public.op_todos t on t.id=s.task_id
    left join workday_private.plan_completion_evidence e using (staff_id,work_day,task_id)
    where s.staff_id=v_staff and s.work_day=v_day
  ) v;
  if v_total<>v_receipt.task_count or v_total not between 1 and 50 then
    return v_base||jsonb_build_object('status','evidence_unavailable');
  end if;
  return v_base||jsonb_build_object('status','ready','planned',v_total,'confirmed',v_confirmed,
    'open',v_open,'review',v_total-v_confirmed-v_open);
end
$$;
revoke all on function workday_private.read_plan_completion(timestamptz) from public,anon,authenticated,service_role;

create function public.read_staff_plan_completion()
returns jsonb language sql stable security definer set search_path=pg_catalog set row_security=off as $$
  select workday_private.read_plan_completion(statement_timestamp())
$$;
revoke all on function public.read_staff_plan_completion() from public,anon,authenticated,service_role;
grant execute on function public.read_staff_plan_completion() to authenticated;
commit;
