-- Resolve a push event without exposing outbox payloads, device data or task descriptions.
create or replace function app_schedule_private.resolve_device_task_reminder(p_event_id uuid)
returns jsonb
language sql stable security definer
set search_path = ''
set row_security = off
as $$
  with recursive actor as materialized (
    select p.agent_key
    from public.profiles p
    where p.id = auth.uid() and p.active is true and p.agent_key is not null
      and public.has_permission('operations.todos.view') is true
  ), chain(id, item_date, status, rescheduled_to_id, visited) as (
    select task.id, task.item_date, task.status, task.rescheduled_to_id, array[task.id]
    from actor
    join public.op_todo_push_outbox event on event.recipient_key = actor.agent_key
    join public.op_todos task on task.id = event.todo_id and task.assigned_to = actor.agent_key
    where event.id = p_event_id and event.status in ('sending', 'sent')
    union all
    select next_task.id, next_task.item_date, next_task.status, next_task.rescheduled_to_id,
           chain.visited || next_task.id
    from chain
    join public.op_todos next_task on next_task.id = chain.rescheduled_to_id
    join actor on actor.agent_key = next_task.assigned_to
    where chain.status = 'rescheduled'
      and cardinality(chain.visited) < 8 and not next_task.id = any(chain.visited)
  )
  select jsonb_build_object('id', chain.id, 'date', chain.item_date)
  from chain
  where chain.status in ('open', 'done') and chain.item_date is not null
  limit 1
$$;

create or replace function public.resolve_device_task_reminder(p_event_id uuid)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select app_schedule_private.resolve_device_task_reminder(p_event_id)
$$;

revoke all on function app_schedule_private.resolve_device_task_reminder(uuid) from public, anon;
grant execute on function app_schedule_private.resolve_device_task_reminder(uuid) to authenticated;
revoke all on function public.resolve_device_task_reminder(uuid) from public, anon;
grant execute on function public.resolve_device_task_reminder(uuid) to authenticated;
