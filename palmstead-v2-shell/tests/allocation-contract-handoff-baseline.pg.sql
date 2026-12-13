-- Reproduce the pre-migration behavior with the real reversal RPC.
savepoint allocation_contract_baseline;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
do $$
begin
  perform public.revert_allocation('30000000-0000-4000-8000-000000000007');
  if not exists (
    select 1 from public.contract_requests
    where lead_id = '20000000-0000-4000-8000-000000000007'
      and source = 'allocation' and status = 'pending' and note like '%P7 allocated%'
  ) then
    raise exception 'Baseline must reproduce the old plot being left in the pending contract queue';
  end if;
end $$;
rollback to allocation_contract_baseline;
release savepoint allocation_contract_baseline;
