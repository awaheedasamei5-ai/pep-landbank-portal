-- Avoid empty Operations SMS worker calls without changing either cron, enqueue, claim or delivery rules.
create or replace function public.dispatch_op_todo_missed_sms()
returns void
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  v_token text;
  v_dispatch_horizon timestamptz;
begin
  perform public.enqueue_op_todo_due_sms();
  perform public.enqueue_op_todo_missed_sms();
  select decrypted_secret into v_token
  from vault.decrypted_secrets
  where name = 'op_todo_sms_worker_token'
  limit 1;
  if v_token is null then raise exception 'Operations SMS worker token is not configured.'; end if;
  -- Both enqueue routines use clock_timestamp(), not transaction-start now().
  -- Retain a one-minute lookahead for rows/leases approaching eligibility
  -- while pg_net is waiting to dispatch. The worker still claims only due
  -- rows and recovers only expired leases at its own transaction time.
  v_dispatch_horizon := clock_timestamp() + interval '1 minute';
  if exists (select 1 from public.op_todo_reminder_settings where singleton)
    and not exists (
      select 1 from public.op_todo_sms_outbox
      where status = 'queued' and next_attempt_at <= v_dispatch_horizon
    )
    and not exists (
      select 1 from public.op_todo_sms_outbox
      where status = 'sending' and lease_until <= v_dispatch_horizon
    )
  then
    return;
  end if;

  -- Missing settings still reach the existing worker's diagnostic path.
  perform net.http_post(
    url := 'https://sbydzrlzqxcdbudjaube.supabase.co/functions/v1/process-op-todo-missed-sms',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-internal-secret', v_token),
    body := jsonb_build_object('source', 'operations_task_reminders')
  );
end;
$$;
