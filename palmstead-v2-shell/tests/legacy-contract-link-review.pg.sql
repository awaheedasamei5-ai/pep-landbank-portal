savepoint legacy_review;

insert into storage.buckets(id, public) values ('contract-pdfs', false);
insert into storage.objects(bucket_id,name) values
  ('contract-pdfs','fixtures/review.pdf'),('contract-pdfs','fixtures/review-stale.pdf');

do $$
declare
  client_id constant uuid := '20000000-0000-4000-8000-000000000007';
  other_id constant uuid := '20000000-0000-4000-8000-000000000008';
  manager_id constant text := '10000000-0000-4000-8000-000000000001';
  staff_id constant text := '10000000-0000-4000-8000-000000000002';
  proof constant text := 'Verified the PDF against the signed issuance register.';
  pdf_id uuid;
  stale_pdf uuid;
  active_log uuid;
  cross_client_log uuid;
  removed_log uuid;
  spare_log uuid;
  allocation_request bigint;
  restored_token text;
  retried_token text;
begin
  insert into public.contract_generations(lead_id,pdf_storage_path)
    values (client_id,'fixtures/review.pdf') returning id into pdf_id;
  select id into strict allocation_request from public.contract_requests
    where lead_id = client_id and source = 'allocation' and status = 'pending';
  insert into public.contract_generations(lead_id,pdf_storage_path,contract_request_id)
    values (client_id,'fixtures/review-stale.pdf',allocation_request) returning id into stale_pdf;
  insert into public.contracts(lead_id) values (client_id) returning id into active_log;
  insert into public.contracts(lead_id) values (client_id) returning id into removed_log;
  insert into public.contracts(lead_id) values (client_id) returning id into spare_log;
  insert into public.contracts(lead_id) values (other_id) returning id into cross_client_log;
  insert into public.contract_share_links(contract_generation_id,lead_id,storage_path,token)
    values (pdf_id,client_id,'fixtures/review.pdf','review-token'),
      (stale_pdf,client_id,'fixtures/review-stale.pdf','stale-review-token');
  update public.contracts set voided_at = now() where id = removed_log;

  if public.resolve_deliverable_contract_link('review-token') is not null then
    raise exception 'The legacy link must start blocked';
  end if;
  perform set_config('request.jwt.claim.sub',staff_id,true);
  begin
    perform public.list_legacy_contract_review_logs(pdf_id);
    raise exception 'Staff must not read Management review candidates';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.review_legacy_contract_link(pdf_id,active_log,proof);
    raise exception 'Staff must not restore a link';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub',manager_id,true);
  if (select count(*) from public.list_legacy_contract_review_logs(pdf_id)) <> 2 then
    raise exception 'Only active unlinked issuance logs for the same client should appear';
  end if;
  begin
    perform public.review_legacy_contract_link(pdf_id, cross_client_log, proof);
    raise exception 'A different client log must be refused';
  exception when check_violation then
    if position('no longer eligible' in sqlerrm) = 0 then raise; end if;
  end;
  begin
    perform public.review_legacy_contract_link(pdf_id, removed_log, proof);
    raise exception 'A removed log must be refused';
  exception when check_violation then
    if position('no longer eligible' in sqlerrm) = 0 then raise; end if;
  end;
  restored_token := public.review_legacy_contract_link(pdf_id,active_log,proof);
  retried_token := public.review_legacy_contract_link(pdf_id,active_log,proof);
  if restored_token is distinct from 'review-token' or retried_token is distinct from 'review-token'
     or public.resolve_deliverable_contract_link('review-token') is distinct from 'fixtures/review.pdf'
     or (select count(*) from app_allocation_private.legacy_contract_issuance_reviews
       where generation_id = pdf_id and reviewed_by = manager_id::uuid and reason = proof) <> 1 then
    raise exception 'Approval and retry must restore the original link and record one review';
  end if;
  update public.contracts set voided_at = now() where id = active_log;
  if public.resolve_deliverable_contract_link('review-token') is not null then
    raise exception 'Removal of the verified log must revoke the restored link';
  end if;

  perform public.revert_allocation('30000000-0000-4000-8000-000000000007');
  begin
    perform public.review_legacy_contract_link(stale_pdf,spare_log,proof);
    raise exception 'Review must not restore a contract with a stale allocation';
  exception when check_violation then
    if position('still cannot be shared' in sqlerrm) = 0 then raise; end if;
  end;
  if exists (select 1 from app_allocation_private.legacy_contract_issuance_reviews where generation_id=stale_pdf) then
    raise exception 'A rejected approval must roll back its review record';
  end if;
end $$;

rollback to legacy_review;
release savepoint legacy_review;
