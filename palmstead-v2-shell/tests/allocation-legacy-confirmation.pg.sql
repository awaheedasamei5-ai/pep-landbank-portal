-- Run inside the rehearsal's transaction. Rollback restores the legacy
-- routine and the original synthetic inventory for the rest of the suite.
do $$
begin
  if has_function_privilege('authenticated','app_allocation_private.confirm_allocation(uuid,text,text)','EXECUTE')
     or has_function_privilege('anon','app_allocation_private.confirm_allocation(uuid,text,text)','EXECUTE')
     or has_function_privilege('service_role','app_allocation_private.confirm_allocation(uuid,text,text)','EXECUTE')
     or has_function_privilege('anon','public.confirm_allocation(uuid,text,text)','EXECUTE')
     or has_function_privilege('anon','public.confirm_current_allocation_review(uuid,text,text,uuid,text)','EXECUTE') then
    raise exception 'Legacy and private confirmation entry points must have the intended grants';
  end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
do $$
declare
  request_id constant uuid := '30000000-0000-4000-8000-000000000007';
  photo constant text := 'fixture-owner/' || request_id || '.jpg';
begin
  begin
    perform public.confirm_allocation(request_id, 'P7');
    raise exception 'A legacy client must never confirm without the current review';
  exception when check_violation then
    if position('Refresh Allocations before confirming' in sqlerrm)=0 then raise; end if;
  end;
  begin
    perform public.confirm_current_allocation_review(request_id, 'P7', null,
      '40000000-0000-4000-8000-000000000001', photo);
    raise exception 'The current endpoint must reject a stale review identifier';
  exception when check_violation then
    if position('allocation review changed' in sqlerrm)=0 then raise; end if;
  end;
end $$;

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
do $$
begin
  perform public.confirm_current_allocation_review('30000000-0000-4000-8000-000000000007', 'P7', null, null,
    'fixture-owner/30000000-0000-4000-8000-000000000007.jpg');
  raise exception 'The review endpoint must not grant a new cross-staff permission';
exception when insufficient_privilege then
  if position('no longer available for confirmation' in sqlerrm)=0 then raise; end if;
end $$;

reset role;
do $$
begin
  if exists (select 1 from public.allocation_requests where status='Allocated')
     or exists (select 1 from public.plots where lead_id is not null)
     or exists (select 1 from public.contract_requests)
     or exists (select 1 from public.audit_events) then
    raise exception 'Rejected calls must leave requests, inventory, contracts and audits untouched';
  end if;
end $$;

set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
  if (public.confirm_current_allocation_review('30000000-0000-4000-8000-000000000001', 'P1', null, null,
      'fixture/30000000-0000-4000-8000-000000000001.jpg')->>'ok')::boolean is distinct from true then
    raise exception 'Management must still be able to confirm a current review';
  end if;
  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
  if (public.confirm_current_allocation_review('30000000-0000-4000-8000-000000000007', 'P7', null, null,
      'fixture-owner/30000000-0000-4000-8000-000000000007.jpg')->>'ok')::boolean is distinct from true then
    raise exception 'Requesting staff must still be able to confirm a current review';
  end if;
  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000005',true);
  if (public.confirm_current_allocation_review('30000000-0000-4000-8000-000000000008', 'P8', null, null,
      'fixture/30000000-0000-4000-8000-000000000008.jpg')->>'ok')::boolean is distinct from true then
    raise exception 'A designated allocator must still be able to confirm a current review';
  end if;
end $$;
reset role;

do $$
begin
  if (select count(*) from public.allocation_requests where status='Allocated') <> 3
     or (select count(*) from public.plots where lead_id is not null and status='Allocated') <> 3
     or (select count(*) from public.contract_requests) <> 3
     or (select count(*) from public.audit_events where event_type='allocation.confirmed') <> 3 then
    raise exception 'The private routine must still write all expected allocation results';
  end if;
end $$;
