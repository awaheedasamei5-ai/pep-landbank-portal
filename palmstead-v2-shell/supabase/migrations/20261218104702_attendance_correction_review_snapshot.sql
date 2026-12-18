-- Preserve existing role and row policies. The punch and decision commit together.
create function public.review_attendance_correction_snapshot(
  p_request_id uuid,
  p_log_id uuid,
  p_field text,
  p_original timestamptz,
  p_proposed timestamptz,
  p_decision text
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  actor text;
  request public.attendance_corrections%rowtype;
  punch public.attendance_log%rowtype;
  last_punch timestamptz;
  outcome text;
begin
  actor := public.my_key();
  if auth.uid() is null or actor is null or public.my_role() is distinct from 'manager' then
    raise exception 'Management access required.' using errcode = '42501';
  end if;

  if p_decision is null or p_decision not in ('apply', 'reject') then
    raise exception 'Unknown review decision.' using errcode = '22023';
  end if;

  -- Lock the attendance record first, matching attendance deletes and their FK cascade.
  select * into punch from public.attendance_log where id = p_log_id for update;
  if not found then return 'stale_request'; end if;
  select * into request from public.attendance_corrections where id = p_request_id for update;
  if not found
    or request.status is distinct from 'submitted'
    or request.attendance_log_id is distinct from punch.id
    or request.staff_key is distinct from punch.staff_key
    or request.field is distinct from p_field
    or request.original_value is distinct from p_original
    or request.proposed_value is distinct from p_proposed then
    return 'stale_request';
  end if;

  if p_decision = 'apply' then
    if request.field = 'sign_in_at' then
      last_punch := punch.sign_in_at;
    elsif request.field = 'sign_out_at' then
      last_punch := punch.sign_out_at;
    else
      return 'stale_request';
    end if;
    if request.proposed_value is null or last_punch is distinct from request.original_value then
      return 'stale_punch';
    end if;

    if request.field = 'sign_in_at' then
      update public.attendance_log set sign_in_at = request.proposed_value where id = punch.id;
    else
      update public.attendance_log set sign_out_at = request.proposed_value where id = punch.id;
    end if;
    if not found then raise exception 'The attendance record was not updated.'; end if;
    outcome := 'applied';
  else
    outcome := 'rejected';
  end if;

  update public.attendance_corrections
  set status = outcome, reviewed_by = actor, reviewed_at = statement_timestamp()
  where id = request.id and status = 'submitted';
  if not found then raise exception 'The decision was not saved.'; end if;

  return outcome;
end;
$$;

revoke execute on function public.review_attendance_correction_snapshot(uuid, uuid, text, timestamptz, timestamptz, text) from public, anon;
grant execute on function public.review_attendance_correction_snapshot(uuid, uuid, text, timestamptz, timestamptz, text) to authenticated;
