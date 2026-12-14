savepoint replacement;

insert into storage.buckets(id, public) values ('contract-pdfs', false);
insert into storage.objects(bucket_id,name) values ('contract-pdfs','fixtures/replacement.pdf');

do $$
declare
  client_id constant uuid := '20000000-0000-4000-8000-000000000007';
  manager_id constant text := '10000000-0000-4000-8000-000000000001';
  staff_id constant text := '10000000-0000-4000-8000-000000000002';
  proof constant text := 'Compared this PDF with the original signed issuance register.';
  pdf_id uuid;
  request_id bigint;
  original_log uuid;
  verified_log uuid;
  removed_log uuid;
  different_client_log uuid;
  first_token text;
  second_token text;
begin
  select id into strict request_id from public.contract_requests
    where lead_id = client_id and source = 'allocation' and status = 'pending';
  insert into public.contract_generations(contract_request_id,lead_id,pdf_storage_path)
    values (request_id,client_id,'fixtures/replacement.pdf') returning id into pdf_id;
  insert into public.contracts(lead_id) values (client_id) returning id into original_log;
  insert into public.contracts(lead_id) values (client_id) returning id into verified_log;
  insert into public.contracts(lead_id) values (client_id) returning id into removed_log;
  insert into public.contracts(lead_id) values ('20000000-0000-4000-8000-000000000008') returning id into different_client_log;
  insert into public.contract_share_links(contract_generation_id,lead_id,storage_path,token)
    values (pdf_id,client_id,'fixtures/replacement.pdf','original-withdrawn-token');
  update public.contracts set voided_at = now() where id = removed_log;

  perform set_config('request.jwt.claim.sub',manager_id,true);
  perform public.review_legacy_contract_link(pdf_id,original_log,proof);
  begin
    perform public.replace_withdrawn_legacy_contract_link(pdf_id,verified_log,proof);
    raise exception 'An unwithdrawn approval cannot mint a replacement link';
  exception when check_violation then
    if position('no longer eligible' in sqlerrm) = 0 then raise; end if;
  end;
  perform public.withdraw_legacy_contract_link_review(pdf_id,'The initial decision was withdrawn before reissue.');
  perform set_config('request.jwt.claim.sub',staff_id,true);
  begin
    perform public.list_legacy_contract_replacement_logs(pdf_id);
    raise exception 'Staff must not see the replacement choices';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.replace_withdrawn_legacy_contract_link(pdf_id,verified_log,proof);
    raise exception 'Staff must not mint a replacement';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub',manager_id,true);
  if (select count(*) from public.list_legacy_contract_replacement_logs(pdf_id)) <> 2 then
    raise exception 'Only active same-client logs should be offered';
  end if;
  begin
    perform public.replace_withdrawn_legacy_contract_link(pdf_id,different_client_log,proof);
    raise exception 'A different client log must be refused';
  exception when check_violation then
    if position('no longer eligible' in sqlerrm) = 0 then raise; end if;
  end;

  update public.contract_requests set status = 'fulfilled', contract_generation_id = pdf_id where id = request_id;
  first_token := public.replace_withdrawn_legacy_contract_link(pdf_id,verified_log,proof);
  second_token := public.replace_withdrawn_legacy_contract_link(pdf_id,verified_log,proof);
  if first_token is null or first_token !~ '^[a-f0-9]{48}$' or second_token is distinct from first_token
    or public.resolve_deliverable_contract_link('original-withdrawn-token') is not null
    or public.resolve_deliverable_contract_link(first_token) is distinct from 'fixtures/replacement.pdf'
    or (select count(*) from public.contract_share_links where contract_generation_id=pdf_id) <> 2
    or not exists (select 1 from app_allocation_private.legacy_contract_link_replacements
      where generation_id = pdf_id and contract_id = verified_log and reviewed_by = manager_id::uuid and reason = proof) then
    raise exception 'Only the new token should restore access, and retry must reuse it with one recorded review';
  end if;
  if public.contract_links_are_deliverable_for_sms(array[first_token,first_token]) is distinct from true
    or public.contract_links_are_deliverable_for_sms(array[first_token,'original-withdrawn-token']) is distinct from false
    or public.contract_links_are_deliverable_for_sms(array[first_token,null]) is distinct from false
    or public.contract_links_are_deliverable_for_sms(array[]::text[]) is distinct from false
    or has_function_privilege('authenticated','public.contract_links_are_deliverable_for_sms(text[])','execute')
    or has_function_privilege('anon','public.contract_links_are_deliverable_for_sms(text[])','execute')
    or not has_function_privilege('service_role','public.contract_links_are_deliverable_for_sms(text[])','execute') then
    raise exception 'The SMS gate must verify the whole batch and allow service-role use only';
  end if;

  -- Rehearse a direct revocation, then roll back this synthetic branch
  -- so the existing issuance-log and allocation checks can still run.
  begin
    perform set_config('request.jwt.claim.sub',staff_id,true);
    begin
      perform public.get_legacy_contract_replacement_audit(pdf_id);
      raise exception 'Staff must not read the replacement audit';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.revoke_legacy_contract_replacement_link(pdf_id,'Wrong replacement recipient was identified.');
      raise exception 'Staff must not revoke the replacement';
    exception when insufficient_privilege then null;
    end;
    perform set_config('request.jwt.claim.sub',manager_id,true);
    begin
      perform public.revoke_legacy_contract_replacement_link(pdf_id,'short');
      raise exception 'A substantive reason is required';
    exception when check_violation then
      if position('Record why' in sqlerrm) = 0 then raise; end if;
    end;
    perform public.revoke_legacy_contract_replacement_link(pdf_id,'Wrong replacement recipient was identified.');
    perform public.revoke_legacy_contract_replacement_link(pdf_id,'Never replace the original reason.');
    if public.contract_links_are_deliverable_for_sms(array[first_token]) is distinct from false
      or public.resolve_deliverable_contract_link(first_token) is not null
      or public.resolve_deliverable_contract_link('original-withdrawn-token') is not null
      or not exists (select 1 from public.get_legacy_contract_replacement_audit(pdf_id)
        where revoked_by = manager_id::uuid and revoked_at is not null
          and revocation_reason = 'Wrong replacement recipient was identified.')
      or not exists (select 1 from public.contract_generations where id=pdf_id and voided_at is null)
      or not exists (select 1 from public.contracts where id=verified_log and voided_at is null) then
      raise exception 'Revocation must block both links and preserve the original evidence';
    end if;
    begin
      perform public.replace_withdrawn_legacy_contract_link(pdf_id,verified_log,proof);
      raise exception 'Retry cannot reopen or remint a revoked replacement';
    exception when check_violation then
      if position('still cannot be shared' in sqlerrm) = 0 then raise; end if;
    end;
    raise exception using errcode = 'PZ001', message = 'roll back successful synthetic revocation';
  exception when sqlstate 'PZ001' then null;
  end;

  update public.contracts set voided_at = now() where id = verified_log;
  if public.resolve_deliverable_contract_link(first_token) is not null then
    raise exception 'Removing the replacement log must revoke the replacement token';
  end if;
  update public.contracts set voided_at = null where id = verified_log;
  perform public.revert_allocation('30000000-0000-4000-8000-000000000007');
  if public.resolve_deliverable_contract_link(first_token) is not null then
    raise exception 'Undo must also block the new token';
  end if;
  begin
    perform public.replace_withdrawn_legacy_contract_link(pdf_id,verified_log,proof);
    raise exception 'A stale allocation must block a replacement retry';
  exception when check_violation then
    if position('still cannot be shared' in sqlerrm) = 0 then raise; end if;
  end;
end $$;

set constraints all immediate;
rollback to replacement;
release savepoint replacement;
