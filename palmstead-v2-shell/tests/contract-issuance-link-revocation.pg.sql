savepoint issuance_link_revocation;

do $$
declare
  lead_id constant uuid := '20000000-0000-4000-8000-000000000007';
  old_pdf uuid;
  independent_pdf uuid;
  removed_log bigint;
  revoke_on_removal boolean := current_setting('fixture.revoke_issued_link')::boolean;
begin
  insert into public.contract_generations(lead_id,pdf_storage_path)
  values (lead_id,'fixture/linked-contract.pdf') returning id into old_pdf;
  insert into public.contract_generations(lead_id,pdf_storage_path)
  values (lead_id,'fixture/independent-contract.pdf') returning id into independent_pdf;
  insert into public.contracts(lead_id,issued_generation_id)
  values (lead_id,old_pdf) returning id into removed_log;
  -- Same client, separate active issuance log. It cannot authorize the other PDF.
  insert into public.contracts(lead_id) values (lead_id);

  insert into public.contract_share_links(contract_generation_id,lead_id,storage_path,token)
  values (old_pdf,lead_id,'fixture/linked-contract.pdf','fixture-linked'),
    (independent_pdf,lead_id,'fixture/independent-contract.pdf','fixture-independent');

  if public.resolve_deliverable_contract_link('fixture-linked') is distinct from 'fixture/linked-contract.pdf' then
    raise exception 'The active issued contract must initially be deliverable';
  end if;

  update public.contracts set voided_at = now() where id = removed_log;

  if (public.resolve_deliverable_contract_link('fixture-linked') is null) is distinct from revoke_on_removal then
    raise exception 'Existing-token eligibility differs from the expected pre-fix or repaired behavior';
  end if;
  if public.resolve_deliverable_contract_link('fixture-independent') is distinct from 'fixture/independent-contract.pdf'
     or not exists (select 1 from public.contract_generations where id=old_pdf and voided_at is null)
     or not exists (select 1 from public.contract_share_links where token='fixture-linked') then
    raise exception 'Removing an issuance log must preserve the separate contract and the audit records';
  end if;

  if revoke_on_removal then
    begin
      insert into public.contract_share_links(contract_generation_id,lead_id,storage_path,token)
      values (old_pdf,lead_id,'fixture/linked-contract.pdf','another-fixture-link');
      raise exception 'The sharing guard must reject a new link for the same retired issuance';
    exception when check_violation then
      if position('contract can no longer be shared' in sqlerrm) = 0 then raise; end if;
    end;
  end if;
end $$;

rollback to issuance_link_revocation;
release savepoint issuance_link_revocation;
