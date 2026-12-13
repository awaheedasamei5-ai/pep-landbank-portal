-- Fixture 7 confirmed P7 before the migration and P14 through a fresh
-- review afterward. Legacy request validation and recovery share that data.
do $$
declare
  client_id constant uuid := '20000000-0000-4000-8000-000000000007';
  other_client_id constant uuid := '20000000-0000-4000-8000-000000000008';
  allocation_id constant uuid := '30000000-0000-4000-8000-000000000007';
  stale_request bigint;
  fresh_request bigint;
  fulfilled_history bigint;
  manual_request bigint;
  client_request bigint;
  generation_id bigint;
begin
  select id into strict stale_request from public.contract_requests
  where lead_id = client_id and source = 'allocation' and note like 'Auto-requested: plot(s) P7 allocated to %'
    and status = 'allocation_reversed' and allocation_request_id is null;
  select id into strict fresh_request from public.contract_requests
  where lead_id = client_id and source = 'allocation' and note like 'Auto-requested: plot(s) P14 allocated to %'
    and status = 'pending' and allocation_request_id = allocation_id;

  begin
    update public.contract_requests set status = 'fulfilled' where id = stale_request;
    raise exception 'A closed request must never be fulfilled from a stale tab';
  exception when check_violation then
    if position('The allocation for this contract request changed' in sqlerrm) = 0 then raise; end if;
  end;
  begin
    insert into public.contract_generations(contract_request_id, lead_id) values (stale_request, client_id);
    raise exception 'A stale request must never generate a new contract';
  exception when check_violation then
    if position('The allocation for this contract request changed' in sqlerrm) = 0 then raise; end if;
  end;
  begin
    insert into public.contract_generations(contract_request_id, lead_id) values (fresh_request, other_client_id);
    raise exception 'A replacement request must stay with its original client';
  exception when check_violation then
    if position('must belong to the same client' in sqlerrm) = 0 then raise; end if;
  end;

  insert into public.contract_generations(contract_request_id, lead_id) values (fresh_request, client_id)
  returning id into generation_id;
  update public.contract_requests set status = 'fulfilled', contract_generation_id = generation_id
  where id = fresh_request;
  fulfilled_history := fresh_request;

  insert into public.contract_requests(lead_id, client_name, note, source)
  values (client_id, 'Synthetic Client', 'Auto-requested: plot(s) P14 allocated to Synthetic Client', 'allocation')
  returning id into fresh_request;
  insert into public.contract_requests(lead_id, source) values (client_id, 'staff') returning id into manual_request;
  insert into public.contract_requests(lead_id, source) values (client_id, 'client') returning id into client_request;

  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
  if (public.revert_allocation(allocation_id)->>'ok')::boolean is distinct from true then
    raise exception 'Undo must work with automatic, manual and fulfilled requests on record';
  end if;
  if not exists (select 1 from public.contract_requests where id = fresh_request and status = 'allocation_reversed')
     or (select count(*) from public.contract_requests where id in (manual_request, client_request) and status = 'pending') <> 2
     or not exists (select 1 from public.contract_requests where id = fulfilled_history and status = 'fulfilled'
       and contract_generation_id = generation_id)
     or not exists (select 1 from public.contract_generations where id = generation_id and contract_request_id = fulfilled_history) then
    raise exception 'Undo must retire only the open automatic request and preserve issued and independent work';
  end if;

  begin
    insert into public.contract_generations(contract_request_id, lead_id) values (fulfilled_history, client_id);
    raise exception 'Issued history can be read, but new issuance must validate its allocation';
  exception when check_violation then
    if position('The allocation for this contract request changed' in sqlerrm) = 0 then raise; end if;
  end;
  insert into public.contract_generations(contract_request_id, lead_id) values (manual_request, client_id);
  update public.contract_requests set status = 'fulfilled' where id = manual_request;
  if not exists (select 1 from public.contract_requests where id = manual_request and status = 'fulfilled') then
    raise exception 'Independent manual requests must still work before allocation';
  end if;
end $$;

do $$
declare
  client_id constant uuid := '20000000-0000-4000-8000-000000000008';
  legacy_request bigint;
begin
  select id into strict legacy_request from public.contract_requests
  where lead_id = client_id and source = 'allocation' and status = 'pending' and allocation_request_id is null;

  insert into public.contract_generations(contract_request_id, lead_id) values (legacy_request, client_id);
  delete from public.allocation_requests where id = '30000000-0000-4000-8000-000000000008';
  if not exists (select 1 from public.contract_requests where id = legacy_request and status = 'allocation_reversed') then
    raise exception 'Removing a confirmed allocation must also close its unfinished automatic request';
  end if;
end $$;
