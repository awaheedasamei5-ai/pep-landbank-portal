begin;
-- Preserve the existing plan and letter if a closure was added after booking.
create or replace function public.guard_existing_annual_leave_closure()
returns trigger
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
begin
  if (new.status = 'approved' or (old.status = 'planned' and new.status = 'pending'))
     and old.status is distinct from new.status and new.is_emergency is not true
     and pg_catalog.jsonb_typeof(new.dates) = 'array'
  then
    -- Closure edits already take this table's row-exclusive lock. Wait for
    -- one in flight, then check in a fresh read-committed statement. The
    -- share lock is compatible with other approvals/ordinary calendar reads.
    -- A closure saved after this approval commits does not revoke leave.
    lock table public.leave_holidays in share mode;
    if exists (
      select 1 from public.leave_holidays h
      where new.dates ? pg_catalog.to_char(h.holiday_date, 'YYYY-MM-DD')
    ) then
      raise exception 'These leave dates now include a company closure or configured holiday. Choose new dates before approval.'
        using errcode = 'PLV01';
    end if;
  end if;
  return new;
end
$$;

revoke all on function public.guard_existing_annual_leave_closure() from public, anon, authenticated;

create trigger leave_existing_annual_closure_guard
before update of status on public.leave_requests
for each row execute function public.guard_existing_annual_leave_closure();

CREATE OR REPLACE FUNCTION public.promote_due_planned_leave()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET row_security TO 'off'
AS $function$
declare
  v_today date := (now() at time zone 'Africa/Accra')::date;
  v_rec record;
  v_manager record;
  v_start date;
  v_staff_message text;
  v_management_message text;
  v_count integer := 0;
begin
  for v_rec in
    select request.*,
      (select min((date_text.value)::date)
       from jsonb_array_elements_text(
         case when jsonb_typeof(request.dates) = 'array' then request.dates else '[]'::jsonb end
       ) as date_text(value)
       where date_text.value ~ '^\d{4}-\d{2}-\d{2}$') as first_leave_date
    from public.leave_requests as request
    where request.status = 'planned'
      and request.auto_submitted_at is null
    for update of request skip locked
  loop
    v_start := v_rec.first_leave_date;
    if v_start is null or v_start < v_today or v_start > v_today + 7 then
      continue;
    end if;

    begin
      update public.leave_requests
      set status = 'pending', auto_submitted_at = now()
      where id = v_rec.id and status = 'planned';
      if not found then
        continue;
      end if;
    exception when sqlstate 'PLV01' then
      -- A newly configured closure holds this plan for date review,
      -- not the rest of the batch. No notices or SMS are written for it.
      continue;
    end;

    v_staff_message := 'Reminder: your planned leave (' || v_rec.days_count || ' working day(s)) starts on '
      || to_char(v_start, 'FMDay DD Month YYYY')
      || ' and has been sent to Management for review. Open Palmstead > Leave for updates.';
    v_management_message := 'Leave plan due: ' || v_rec.agent_name || '''s leave (' || v_rec.days_count
      || ' working day(s)) starts on ' || to_char(v_start, 'FMDay DD Month YYYY')
      || ' and is waiting in the Management queue. Open Palmstead > Leave to review.';

    insert into public.messages (sender_key, sender_name, recipient_key, body, kind, ref_type, ref_id)
    values ('system', 'Palmstead Leave', v_rec.agent_key, v_staff_message, 'leave_auto_submitted', 'leave_request', v_rec.id);

    for v_manager in
      select profile.agent_key
      from public.profiles as profile
      where profile.role = 'manager' and profile.active = true and profile.agent_key is not null
        and profile.agent_key <> v_rec.agent_key
    loop
      insert into public.messages (sender_key, sender_name, recipient_key, body, kind, ref_type, ref_id)
      values ('system', 'Palmstead Leave', v_manager.agent_key, v_management_message, 'leave_auto_submitted', 'leave_request', v_rec.id);
    end loop;

    perform public.enqueue_leave_sms(v_rec.id, 'auto-submit:' || v_rec.id::text, v_rec.agent_key,
      (select profile.phone from public.profiles as profile where profile.agent_key = v_rec.agent_key limit 1),
      v_staff_message
    );

    for v_manager in
      select profile.agent_key, profile.phone from public.profiles as profile
      where profile.role = 'manager' and profile.active = true and profile.agent_key is not null
        and profile.agent_key <> v_rec.agent_key
    loop
      perform public.enqueue_leave_sms(v_rec.id, 'auto-submit:' || v_rec.id::text, v_manager.agent_key, v_manager.phone, v_management_message);
    end loop;

    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;
commit;
