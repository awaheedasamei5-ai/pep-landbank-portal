savepoint contract_link_recovery;

insert into storage.buckets(id, public) values ('contract-pdfs', false);
insert into storage.objects(bucket_id, name)
values ('contract-pdfs', 'fixtures/recovery.pdf'), ('contract-pdfs', 'fixtures/standalone.pdf');

-- The fixture normally grants only allocation management. Add contract
-- sharing for the three active staff roles exercised by this test.
create or replace function public.has_permission(permission text) returns boolean language sql stable
as $$ select case when permission = 'contracts.generate' then public.my_key() is not null
  else permission = 'allocations.manage'
    and (coalesce(public.my_role()='manager',false) or coalesce(public.my_key()='elias',false)) end $$;

do $$
declare
  client_id constant uuid := '20000000-0000-4000-8000-000000000007';
  allocation_id constant uuid := '30000000-0000-4000-8000-000000000007';
  manager_id constant text := '10000000-0000-4000-8000-000000000001';
  other_staff_id constant text := '10000000-0000-4000-8000-000000000003';
  request_id bigint;
  generation_id uuid;
  standalone_id uuid;
  recovered_token text;
begin
  update public.leads set agent_key = 'fixture-owner' where id = client_id;
  select id into strict request_id from public.contract_requests
    where lead_id = client_id and source = 'allocation' and status = 'pending';
  insert into public.contract_generations(contract_request_id,lead_id,pdf_storage_path)
    values (request_id,client_id,'fixtures/recovery.pdf') returning id into generation_id;
  perform set_config('request.jwt.claim.sub',manager_id,true);

  begin
    perform public.ensure_issued_contract_share_link(generation_id);
    raise exception 'An unfinished contract request does not authorize link creation';
  exception when check_violation then
    if position('request for this contract has not completed issuance' in sqlerrm) = 0 then raise; end if;
  end;

  -- Simulate a legacy Pipeline issuance where the final share-link call failed.
  update public.contract_requests set status = 'fulfilled', contract_generation_id = generation_id where id = request_id;
  perform set_config('request.jwt.claim.sub',other_staff_id,true);
  begin
    perform public.ensure_issued_contract_share_link(generation_id);
    raise exception 'Unassigned staff cannot obtain a share link';
  exception when check_violation then
    if position('active stored client contract' in sqlerrm) = 0 then raise; end if;
  end;

  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
  recovered_token := public.ensure_issued_contract_share_link(generation_id);
  if recovered_token is null or recovered_token is distinct from public.ensure_issued_contract_share_link(generation_id)
    or (select count(*) from public.contract_share_links where contract_generation_id = generation_id) <> 1
    or public.resolve_deliverable_contract_link(recovered_token) is distinct from 'fixtures/recovery.pdf' then
    raise exception 'Recovering a link twice must reuse the same token and stored PDF';
  end if;

  perform set_config('request.jwt.claim.sub',manager_id,true);
  perform public.revert_allocation(allocation_id);
  begin
    perform public.ensure_issued_contract_share_link(generation_id);
    raise exception 'Undo must stop recovery of previously valid links';
  exception when check_violation then
    if position('current allocation' in sqlerrm) = 0 then raise; end if;
  end;
  if public.resolve_deliverable_contract_link(recovered_token) is not null then
    raise exception 'The recovered link must also stop resolving after Undo';
  end if;

  insert into public.contract_generations(lead_id,pdf_storage_path)
    values (client_id,'fixtures/standalone.pdf') returning id into standalone_id;
  insert into public.contracts(lead_id, issued_generation_id) values (client_id, standalone_id);
  if public.ensure_issued_contract_share_link(standalone_id) is null then
    raise exception 'A standalone PDF with an exact active issuance log can be shared';
  end if;
  update public.contracts set voided_at = now() where issued_generation_id = standalone_id;
  begin
    perform public.ensure_issued_contract_share_link(standalone_id);
    raise exception 'Removing the issuance log must stop recovery for this PDF';
  exception when check_violation then
    if position('issuance log for this contract was removed' in sqlerrm) = 0 then raise; end if;
  end;
  delete from storage.objects where bucket_id = 'contract-pdfs' and name = 'fixtures/standalone.pdf';
  begin
    perform public.ensure_issued_contract_share_link(standalone_id);
    raise exception 'A missing PDF cannot be recovered';
  exception when check_violation then
    if position('active stored client contract' in sqlerrm) = 0 then raise; end if;
  end;
  if has_function_privilege('anon','public.ensure_issued_contract_share_link(uuid)','execute') then
    raise exception 'Anonymous callers must not mint staff share links';
  end if;
end $$;

rollback to contract_link_recovery;
release savepoint contract_link_recovery;
