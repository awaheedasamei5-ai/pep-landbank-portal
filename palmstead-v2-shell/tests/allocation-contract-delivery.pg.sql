savepoint synthetic_contract_delivery;

do $$
declare
  client_id constant uuid := '20000000-0000-4000-8000-000000000007';
  other_client_id constant uuid := '20000000-0000-4000-8000-000000000008';
  allocation_id constant uuid := '30000000-0000-4000-8000-000000000007';
  issued_request bigint;
  issued_generation bigint;
  manual_generation bigint;
  metadata_id bigint;
begin
  select id into strict issued_request from public.contract_requests
  where lead_id = client_id and source = 'allocation' and status = 'pending';
  insert into public.contract_generations(contract_request_id, lead_id, pdf_storage_path)
  values (issued_request, client_id, 'fixtures/issued-plot.pdf') returning id into issued_generation;
  update public.contract_requests set status = 'fulfilled', contract_generation_id = issued_generation
  where id = issued_request;
  insert into public.contracts(lead_id) values (client_id) returning id into metadata_id;
  insert into public.contract_share_links(contract_generation_id, lead_id, storage_path, token)
  values (issued_generation, client_id, 'fixtures/issued-plot.pdf', 'issued-plot');
  insert into public.contract_share_links(contract_id, lead_id, storage_path, token)
  values (metadata_id, client_id, 'fixtures/issued-plot.pdf', 'linked-metadata'),
    (metadata_id, client_id, 'fixtures/independent-legacy.pdf', 'independent-legacy');
  insert into public.contract_generations(lead_id, pdf_storage_path)
  values (other_client_id, 'fixtures/manual.pdf') returning id into manual_generation;
  insert into public.contract_share_links(contract_generation_id, lead_id, storage_path, token)
  values (manual_generation, other_client_id, 'fixtures/manual.pdf', 'manual');

  if public.resolve_deliverable_contract_link('issued-plot') is distinct from 'fixtures/issued-plot.pdf'
     or public.resolve_deliverable_contract_link('linked-metadata') is distinct from 'fixtures/issued-plot.pdf' then
    raise exception 'An issued PDF with current sign-off should be deliverable before Undo';
  end if;

  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
  perform public.revert_allocation(allocation_id);

  if public.resolve_deliverable_contract_link('issued-plot') is not null
     or public.resolve_deliverable_contract_link('linked-metadata') is not null then
    raise exception 'Previously issued links must stop resolving on Undo';
  end if;
  if public.resolve_deliverable_contract_link('manual') is distinct from 'fixtures/manual.pdf'
     or public.resolve_deliverable_contract_link('independent-legacy') is distinct from 'fixtures/independent-legacy.pdf'
     or not exists (select 1 from public.contract_generations where id = issued_generation and voided_at is null)
     or not exists (select 1 from public.contract_requests where id = issued_request and status = 'fulfilled') then
    raise exception 'Independent links and internal issued history must survive Undo';
  end if;

  begin
    insert into public.contract_share_links(contract_generation_id, lead_id, storage_path, token)
    values (issued_generation, client_id, 'fixtures/issued-plot.pdf', 'new-share');
    raise exception 'A new link for an obsolete issued PDF must be refused';
  exception when check_violation then
    if position('This contract can no longer be shared' in sqlerrm) = 0 then raise; end if;
  end;
  if has_function_privilege('anon','public.resolve_deliverable_contract_link(text)','execute')
     or has_function_privilege('authenticated','public.resolve_deliverable_contract_link(text)','execute')
     or not has_function_privilege('service_role','public.resolve_deliverable_contract_link(text)','execute') then
    raise exception 'Only the service entry point may resolve stored paths';
  end if;
end $$;

rollback to synthetic_contract_delivery;
release savepoint synthetic_contract_delivery;
