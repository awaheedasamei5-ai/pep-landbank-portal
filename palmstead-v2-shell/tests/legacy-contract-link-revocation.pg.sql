savepoint legacy_issuance_revocation;

insert into storage.buckets(id, public) values ('contract-pdfs', false);
insert into storage.objects(bucket_id, name) values ('contract-pdfs', 'fixtures/legacy-old.pdf');
create or replace function public.has_permission(permission text) returns boolean language sql stable
as $$ select permission = 'contracts.generate' and public.my_role() = 'manager' $$;

do $$
declare
  client_id constant uuid := '20000000-0000-4000-8000-000000000007';
  other_id constant uuid := '20000000-0000-4000-8000-000000000008';
  old_generated constant timestamptz := '2026-01-01 10:00:00+00';
  removed_at constant timestamptz := '2026-01-02 10:00:00+00';
  old_pdf uuid;
  new_pdf uuid;
  exact_pdf uuid;
  other_pdf uuid;
  old_log bigint;
  exact_log bigint;
  revoke_legacy boolean := current_setting('fixture.revoke_legacy_contract_link')::boolean;
begin
  insert into public.contract_generations(lead_id, pdf_storage_path, generated_at)
    values (client_id, 'fixtures/legacy-old.pdf', old_generated) returning id into old_pdf;
  insert into public.contract_generations(lead_id, pdf_storage_path, generated_at)
    values (client_id, 'fixtures/legacy-later.pdf', removed_at + interval '1 day') returning id into new_pdf;
  insert into public.contract_generations(lead_id, pdf_storage_path, generated_at)
    values (client_id, 'fixtures/legacy-exact.pdf', old_generated) returning id into exact_pdf;
  insert into public.contract_generations(lead_id, pdf_storage_path, generated_at)
    values (other_id, 'fixtures/legacy-other.pdf', old_generated) returning id into other_pdf;
  insert into public.contracts(lead_id) values (client_id) returning id into old_log;
  insert into public.contracts(lead_id) values (client_id) returning id into exact_log;
  insert into public.contracts(lead_id, issued_generation_id) values (client_id, exact_pdf);

  insert into public.contract_share_links(contract_generation_id, lead_id, storage_path, token)
    values (old_pdf, client_id, 'fixtures/legacy-old.pdf', 'legacy-unlinked-old'),
      (new_pdf, client_id, 'fixtures/legacy-later.pdf', 'legacy-unlinked-later'),
      (exact_pdf, client_id, 'fixtures/legacy-exact.pdf', 'legacy-exact-generation'),
      (other_pdf, other_id, 'fixtures/legacy-other.pdf', 'legacy-other-client');
  insert into public.contract_share_links(contract_id, lead_id, storage_path, token)
    values (old_log, client_id, 'fixtures/legacy-old.pdf', 'legacy-direct-removed'),
      (exact_log, client_id, 'fixtures/legacy-old.pdf', 'legacy-direct-active');

  if public.resolve_deliverable_contract_link('legacy-unlinked-old') is distinct from 'fixtures/legacy-old.pdf'
     or public.resolve_deliverable_contract_link('legacy-direct-removed') is distinct from 'fixtures/legacy-old.pdf' then
    raise exception 'An existing legacy link must initially resolve';
  end if;

  update public.contracts set voided_at = removed_at where id = old_log;
  if public.resolve_deliverable_contract_link('legacy-direct-removed') is not null then
    raise exception 'A link referencing a specific removed log must be denied';
  end if;
  if (public.resolve_deliverable_contract_link('legacy-unlinked-old') is null) is distinct from revoke_legacy then
    raise exception 'The generation-only link should close only with the legacy fix applied';
  end if;
  if public.resolve_deliverable_contract_link('legacy-direct-active') is distinct from 'fixtures/legacy-old.pdf'
    or public.resolve_deliverable_contract_link('legacy-unlinked-later') is distinct from 'fixtures/legacy-later.pdf'
    or public.resolve_deliverable_contract_link('legacy-exact-generation') is distinct from 'fixtures/legacy-exact.pdf'
    or public.resolve_deliverable_contract_link('legacy-other-client') is distinct from 'fixtures/legacy-other.pdf' then
    raise exception 'Active exact records, newer PDFs and unrelated clients must retain access';
  end if;

  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
  if revoke_legacy then
    begin
      perform public.ensure_issued_contract_share_link(old_pdf);
      raise exception 'Staff must not recover an ambiguous legacy share link after removal';
    exception when check_violation then
      if position('An older issuance log was removed' in sqlerrm) = 0 then raise; end if;
    end;
    begin
      insert into public.contract_share_links(contract_generation_id, lead_id, storage_path, token)
        values (old_pdf, client_id, 'fixtures/legacy-old.pdf', 'legacy-attempted-new-link');
      raise exception 'A second legacy link to the same PDF must be denied';
    exception when check_violation then
      if position('contract can no longer be shared' in sqlerrm) = 0 then raise; end if;
    end;
  elsif public.ensure_issued_contract_share_link(old_pdf) is distinct from 'legacy-unlinked-old' then
    raise exception 'Baseline recovery should reproduce the surviving legacy link';
  end if;
end $$;

rollback to legacy_issuance_revocation;
release savepoint legacy_issuance_revocation;
