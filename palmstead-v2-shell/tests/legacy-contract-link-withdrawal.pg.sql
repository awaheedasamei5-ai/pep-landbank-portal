savepoint withdrawal;

insert into storage.buckets(id, public) values ('contract-pdfs', false);
insert into storage.objects(bucket_id,name) values ('contract-pdfs','fixtures/withdrawal.pdf');
create or replace function public.has_permission(permission text) returns boolean language sql stable
as $$ select permission = 'contracts.generate' and public.my_role() = 'manager' $$;

do $$
declare
  client_id constant uuid := '20000000-0000-4000-8000-000000000007';
  manager_id constant text := '10000000-0000-4000-8000-000000000001';
  staff_id constant text := '10000000-0000-4000-8000-000000000002';
  proof constant text := 'Matched the signed issuance register for this PDF.';
  explanation constant text := 'A second record showed that the match was incorrect.';
  pdf_id uuid;
  active_log uuid;
  removed_log uuid;
  recovered_token text;
begin
  insert into public.contract_generations(lead_id,pdf_storage_path)
    values (client_id,'fixtures/withdrawal.pdf') returning id into pdf_id;
  insert into public.contracts(lead_id) values (client_id) returning id into active_log;
  insert into public.contracts(lead_id) values (client_id) returning id into removed_log;
  insert into public.contract_share_links(contract_generation_id,lead_id,storage_path,token)
    values (pdf_id,client_id,'fixtures/withdrawal.pdf','withdrawal-token');
  update public.contracts set voided_at = now() where id = removed_log;

  perform set_config('request.jwt.claim.sub',manager_id,true);
  recovered_token := public.review_legacy_contract_link(pdf_id,active_log,proof);
  if recovered_token is distinct from 'withdrawal-token'
    or public.resolve_deliverable_contract_link(recovered_token) is distinct from 'fixtures/withdrawal.pdf' then
    raise exception 'Fixture requires an already restored public link';
  end if;

  perform set_config('request.jwt.claim.sub',staff_id,true);
  begin
    perform public.get_legacy_contract_link_review(pdf_id);
    raise exception 'Staff must not read Management audit details';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.withdraw_legacy_contract_link_review(pdf_id,explanation);
    raise exception 'Staff must not withdraw a review';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub',manager_id,true);
  begin
    perform public.withdraw_legacy_contract_link_review(pdf_id,'short');
    raise exception 'A substantive withdrawal reason is required';
  exception when check_violation then
    if position('Record why' in sqlerrm) = 0 then raise; end if;
  end;
  perform public.withdraw_legacy_contract_link_review(pdf_id,explanation);
  perform public.withdraw_legacy_contract_link_review(pdf_id,'Do not overwrite the original explanation.');
  if public.resolve_deliverable_contract_link(recovered_token) is not null
    or not exists (select 1 from public.get_legacy_contract_link_review(pdf_id)
      where reason = proof and withdrawal_reason = explanation and withdrawn_at is not null)
    or not exists (select 1 from app_allocation_private.legacy_contract_issuance_reviews
      where generation_id = pdf_id and withdrawn_by = manager_id::uuid)
    or not exists (select 1 from public.contract_generations where id=pdf_id and voided_at is null)
    or not exists (select 1 from public.contracts where id=active_log and voided_at is null) then
    raise exception 'Withdrawal must block delivery and preserve both decisions, the log and the PDF';
  end if;
  begin
    perform public.review_legacy_contract_link(pdf_id,active_log,proof);
    raise exception 'Retrying the old review must not restore a withdrawn link';
  exception when check_violation then
    if position('still cannot be shared' in sqlerrm) = 0 then raise; end if;
  end;
  begin
    perform public.ensure_issued_contract_share_link(pdf_id);
    raise exception 'Staff recovery must not mint another link for the withdrawn review';
  exception when check_violation then
    if position('withdrew the link review' in sqlerrm) = 0 then raise; end if;
  end;
end $$;

rollback to withdrawal;
release savepoint withdrawal;
