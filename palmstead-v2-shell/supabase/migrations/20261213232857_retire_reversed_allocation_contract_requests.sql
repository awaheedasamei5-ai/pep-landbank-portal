-- Keep unfinished automatic contract requests in step with plot sign-off.
-- Installation changes the schema only. Existing rows are checked when used.
alter table public.contract_requests
  add column allocation_request_id uuid,
  add column allocation_resolved_at timestamptz;

create function app_allocation_private.retire_allocation_contract_requests()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.contract_requests
  set status = 'allocation_reversed'
  where lead_id = old.lead_id and source = 'allocation' and status = 'pending';
  return new;
end;
$$;

-- Confirmation checks for a pending contract request after updating status.
-- Retire stale automatic requests first so that check still respects manual requests.
create trigger allocation_retire_contract_requests
after update of status on public.allocation_requests
for each row when (
  (old.status = 'Allocated' and new.status <> 'Allocated')
  or (old.status <> 'Allocated' and new.status = 'Allocated')
)
execute function app_allocation_private.retire_allocation_contract_requests();

create trigger allocation_retire_deleted_contract_requests
after delete on public.allocation_requests
for each row when (old.status = 'Allocated')
execute function app_allocation_private.retire_allocation_contract_requests();

create function app_allocation_private.assert_current_contract_allocation(p_request public.contract_requests)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_request.status = 'allocation_reversed' or not exists (
    select 1 from public.allocation_requests allocation
    where allocation.lead_id = p_request.lead_id
      and allocation.status = 'Allocated'
      and (
        (p_request.allocation_request_id = allocation.id
          and p_request.allocation_resolved_at = allocation.resolved_at)
        or (p_request.allocation_request_id is null
          and p_request.created_at >= allocation.resolved_at
          and p_request.note = 'Auto-requested: plot(s) ' || allocation.plot_number
            || ' allocated to ' || p_request.client_name)
      )
  ) then
    raise exception 'The allocation for this contract request changed. Use the request for the current confirmed allocation.'
      using errcode = '23514';
  end if;
end;
$$;

create function app_allocation_private.guard_allocation_contract_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.allocation_request_id := null;
    new.allocation_resolved_at := null;
    if new.source = 'allocation' then
      select allocation.id, allocation.resolved_at
        into new.allocation_request_id, new.allocation_resolved_at
      from public.allocation_requests allocation
      where allocation.lead_id = new.lead_id and allocation.status = 'Allocated'
        and new.note = 'Auto-requested: plot(s) ' || allocation.plot_number
          || ' allocated to ' || new.client_name
      order by allocation.resolved_at desc nulls last, allocation.id
      limit 1;
      perform app_allocation_private.assert_current_contract_allocation(new);
    end if;
    return new;
  end if;

  if new.allocation_request_id is distinct from old.allocation_request_id
     or new.allocation_resolved_at is distinct from old.allocation_resolved_at
     or (new.source is distinct from old.source and (old.source = 'allocation' or new.source = 'allocation'))
     or (old.source = 'allocation' and (
       new.lead_id is distinct from old.lead_id or new.note is distinct from old.note
       or new.client_name is distinct from old.client_name or new.created_at is distinct from old.created_at
     )) then
    raise exception 'An automatic contract request must keep its original allocation details.' using errcode = '23514';
  end if;

  if old.source = 'allocation' and (
    (old.status = 'allocation_reversed' and new.status is distinct from old.status)
    or (new.status = 'fulfilled' and new.status is distinct from old.status)
    or new.contract_generation_id is distinct from old.contract_generation_id
  ) then
    perform app_allocation_private.assert_current_contract_allocation(old);
  end if;
  return new;
end;
$$;

create trigger contract_request_guard_allocation
before insert or update on public.contract_requests
for each row execute function app_allocation_private.guard_allocation_contract_request();

create function app_allocation_private.guard_allocation_contract_generation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  request public.contract_requests;
begin
  if new.contract_request_id is null then
    return new;
  end if;

  -- Serialize linked generation against retirement of the same request.
  select * into request from public.contract_requests where id = new.contract_request_id for update;
  if request.source = 'allocation' then
    if new.lead_id is distinct from request.lead_id then
      raise exception 'The contract and its allocation request must belong to the same client.' using errcode = '23514';
    end if;
    perform app_allocation_private.assert_current_contract_allocation(request);
  end if;
  return new;
end;
$$;

create trigger contract_generation_guard_allocation
before insert on public.contract_generations
for each row execute function app_allocation_private.guard_allocation_contract_generation();

revoke all on function app_allocation_private.retire_allocation_contract_requests() from public, anon, authenticated;
revoke all on function app_allocation_private.assert_current_contract_allocation(public.contract_requests) from public, anon, authenticated;
revoke all on function app_allocation_private.guard_allocation_contract_request() from public, anon, authenticated;
revoke all on function app_allocation_private.guard_allocation_contract_generation() from public, anon, authenticated;
