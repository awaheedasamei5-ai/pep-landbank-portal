-- A shared assignment has one independently actionable row per assignee.
-- The group ID connects those rows without coupling each person's completion or reminders.
alter table public.op_todos add column if not exists shared_group_id uuid;
create index if not exists op_todos_shared_group_idx on public.op_todos(shared_group_id) where shared_group_id is not null;

create or replace function public.operations_create_shared_todo(p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor public.profiles%rowtype := app_operations_private.current_actor();
  v_keys text[];
  v_key text;
  v_target public.profiles%rowtype;
  v_title text := btrim(coalesce(p_payload->>'title',''));
  v_notes text := nullif(btrim(p_payload->>'notes'),'');
  v_contact text := nullif(btrim(p_payload->>'contact'),'');
  v_date date := nullif(p_payload->>'date','')::date;
  v_start time := nullif(p_payload->>'startTime','')::time;
  v_end time := nullif(p_payload->>'endTime','')::time;
  v_group uuid := gen_random_uuid();
  v_row public.op_todos%rowtype;
  v_ids uuid[] := '{}'::uuid[];
begin
  if v_actor.id is null or not v_actor.active or not public.has_permission('operations.todos.manage')
     or not public.has_permission('operations.todos.view') then
    raise exception 'To-do access is restricted.' using errcode='42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Task details are required.' using errcode='22023';
  end if;
  if length(v_title) not between 1 and 180 or v_date is null
     or length(coalesce(v_notes,'')) > 5000 or length(coalesce(v_contact,'')) > 500
     or (v_start is null) <> (v_end is null) or (v_start is not null and v_end <= v_start) then
    raise exception 'Check the title, details, date, and time range.' using errcode='22023';
  end if;
  if jsonb_typeof(p_payload->'assignees') <> 'array' then
    raise exception 'Choose at least one assignee.' using errcode='22023';
  end if;
  select array_agg(distinct btrim(value)) into v_keys
  from jsonb_array_elements_text(p_payload->'assignees') as item(value)
  where btrim(value) <> '';
  if coalesce(cardinality(v_keys),0) not between 1 and 20 then
    raise exception 'Choose between 1 and 20 colleagues.' using errcode='22023';
  end if;
  -- Validate every target before the first insert. The transaction rolls back on
  -- any later collision, so the shared task is never partly assigned.
  foreach v_key in array v_keys loop
    select * into v_target from public.profiles where agent_key=v_key and active;
    if not found then raise exception 'An assignee is no longer active.' using errcode='22023'; end if;
  end loop;
  foreach v_key in array v_keys loop
    select * into v_target from public.profiles where agent_key=v_key and active;
    insert into public.op_todos
      (owner_key,owner_name,assigned_to,assigned_to_name,assigned_by,assigned_by_name,
       title,notes,contact,item_date,start_time,end_time,shared_group_id)
    values
      (v_actor.agent_key,v_actor.name,v_target.agent_key,v_target.name,v_actor.agent_key,v_actor.name,
       v_title,v_notes,v_contact,v_date,v_start,v_end,v_group)
    returning * into v_row;
    v_ids := array_append(v_ids,v_row.id);
  end loop;
  insert into public.audit_events
    (category,event_type,actor_key,actor_name,entity_type,entity_id,summary,detail,source)
  values
    ('operations','todo_shared_created',v_actor.agent_key,v_actor.name,'operations_todo',v_group::text,
     'Assigned shared task '||v_title,
     jsonb_build_object('groupId',v_group,'todoIds',v_ids,'assignees',v_keys), 'server');
  return jsonb_build_object('groupId',v_group,'todoIds',v_ids,'assignees',v_keys);
end;
$$;

revoke all on function public.operations_create_shared_todo(jsonb) from public, anon;
grant execute on function public.operations_create_shared_todo(jsonb) to authenticated;
