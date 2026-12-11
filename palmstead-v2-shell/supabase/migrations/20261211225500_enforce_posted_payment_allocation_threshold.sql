-- New and reassigned active requests must qualify against the locked client balance.
-- Existing workflow transitions retain the archived-client and duplicate guards.
CREATE OR REPLACE FUNCTION app_allocation_private.guard_new_active_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  client_active boolean;
  client_paid numeric;
  client_total numeric;
  threshold numeric;
  advancing_existing boolean := false;
begin
  if tg_op = 'UPDATE' and old.status = 'Cancelled'
     and (new.status is distinct from old.status or new.lead_id is distinct from old.lead_id) then
    raise exception 'Cancelled allocation requests must remain in history.' using errcode = '23514';
  end if;
  if new.status not in ('Pending', 'Awaiting Authorization', 'Allocated') then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.lead_id is not distinct from old.lead_id
     and new.status is not distinct from old.status then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    advancing_existing := new.lead_id is not distinct from old.lead_id
      and old.status in ('Pending', 'Awaiting Authorization', 'Allocated');
  end if;

  if advancing_existing then
    -- Existing actions may already hold the request row. If a correction
    -- holds the lead first, fail promptly instead of waiting in reverse order.
    begin
      select deleted_at is null into client_active from public.leads
      where id = new.lead_id for update nowait;
    exception when lock_not_available then
      raise exception 'The client record is being updated. Refresh and try again.' using errcode = '55P03';
    end;
  else
    select deleted_at is null, amt_paid, grand_total
      into client_active, client_paid, client_total
    from public.leads where id = new.lead_id for update;
  end if;
  if client_active is distinct from true then
    raise exception 'An active client record is required to advance an allocation request.' using errcode = '23514';
  end if;

  if advancing_existing then
    return new;
  end if;
  select coalesce((select allocation_threshold_pct from public.app_config limit 1), 30)
    into threshold;
  if coalesce(client_total, 0) <= 0
     or coalesce(client_paid, 0) * 100 < client_total * threshold then
    raise exception 'The posted payments do not meet the allocation threshold.' using errcode = '23514';
  end if;

  if exists (
    select 1 from public.allocation_requests
    where lead_id = new.lead_id and id is distinct from new.id
      and status in ('Pending', 'Awaiting Authorization', 'Allocated')
  ) then
    raise exception 'This client already has an active allocation request.' using errcode = '23505';
  end if;
  return new;
end;
$function$;
