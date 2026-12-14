-- An older PDF and an unlinked issuance log cannot be matched reliably.
-- Withhold a generation-only link if a removed legacy log for the same
-- lead could cover the PDF. An exact link takes precedence, and PDFs
-- generated after the recorded removal are outside that removal.
create function app_allocation_private.legacy_contract_issuance_needs_review(
  p_generation public.contract_generations
)
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
    select 1 from public.contracts c
    where c.lead_id = p_generation.lead_id and c.issued_generation_id is null
      and c.voided_at is not null
      and (p_generation.generated_at is null or c.voided_at >= p_generation.generated_at)
  ) and not exists (
    select 1 from public.contracts c where c.issued_generation_id = p_generation.id
  )
$$;

revoke all on function app_allocation_private.legacy_contract_issuance_needs_review(public.contract_generations)
  from public, anon, authenticated;

create or replace function app_allocation_private.contract_link_is_deliverable(p_link public.contract_share_links)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  generation public.contract_generations;
  request public.contract_requests;
begin
  if p_link.contract_generation_id is not null then
    select * into generation from public.contract_generations where id = p_link.contract_generation_id;
    if not found or generation.lead_id is distinct from p_link.lead_id
      or generation.pdf_storage_path is distinct from p_link.storage_path then
      return false;
    end if;
  else
    if not exists (
      select 1 from public.contracts c
      where c.id = p_link.contract_id and c.lead_id = p_link.lead_id and c.voided_at is null
    ) then
      return false;
    end if;
    -- Some older links name only the contract record. Where the stored PDF
    -- identifies a generation, enforce that generation's provenance as well.
    select * into generation from public.contract_generations
    where lead_id = p_link.lead_id and pdf_storage_path = p_link.storage_path
    order by generated_at desc, id
    limit 1;
  end if;

  if p_link.contract_generation_id is not null
    and app_allocation_private.legacy_contract_issuance_needs_review(generation) then
    return false;
  end if;
  if generation.voided_at is not null
    or app_allocation_private.contract_issuance_log_is_removed(generation.id, generation.lead_id) then
    return false;
  end if;
  if generation.contract_request_id is not null then
    select * into request from public.contract_requests where id = generation.contract_request_id;
    if not found then
      return false;
    end if;
    if request.source = 'allocation' then
      perform app_allocation_private.assert_current_contract_allocation(request);
    end if;
  end if;
  return true;
exception when check_violation then
  return false;
end;
$$;

create or replace function public.ensure_issued_contract_share_link(p_generation_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  staff_key text := public.my_key();
  generation public.contract_generations;
  candidate public.contract_share_links;
begin
  if auth.uid() is null or staff_key is null
    or public.has_permission('contracts.generate') is distinct from true then
    raise exception 'You do not have permission to share this contract.' using errcode = '42501';
  end if;

  -- All link recovery calls for the same PDF share one row lock. Locking
  -- also coordinates with Management removing that PDF from the Vault.
  select g.* into generation
  from public.contract_generations g
  join public.leads lead on lead.id = g.lead_id
  where g.id = p_generation_id and lead.deleted_at is null
    and (public.my_role() = 'manager' or staff_key = 'elizabeth' or lead.agent_key = staff_key)
  for update of g;

  if not found or generation.voided_at is not null
    or not exists (select 1 from storage.objects
      where bucket_id = 'contract-pdfs' and name = generation.pdf_storage_path) then
    raise exception 'An active stored client contract is required.' using errcode = '23514';
  end if;

  candidate.contract_generation_id := generation.id;
  candidate.lead_id := generation.lead_id;
  candidate.storage_path := generation.pdf_storage_path;
  if app_allocation_private.contract_issuance_log_is_removed(generation.id, generation.lead_id) then
    raise exception 'The issuance log for this contract was removed.' using errcode = '23514';
  end if;
  if app_allocation_private.legacy_contract_issuance_needs_review(generation) then
    raise exception 'An older issuance log was removed. Management must review this PDF before sharing it.' using errcode = '23514';
  end if;
  if not app_allocation_private.contract_link_is_deliverable(candidate) then
    raise exception 'This contract can no longer be shared. Review the current allocation.' using errcode = '23514';
  end if;

  if generation.contract_request_id is not null and not exists (
    select 1 from public.contract_requests r
    where r.id = generation.contract_request_id and r.lead_id = generation.lead_id
      and r.contract_generation_id = generation.id and r.status = 'fulfilled'
  ) then
    raise exception 'The request for this contract has not completed issuance.' using errcode = '23514';
  end if;

  if generation.contract_request_id is null
    and not exists (select 1 from public.contracts
      where issued_generation_id = generation.id and lead_id = generation.lead_id and voided_at is null)
    and not exists (select 1 from public.contract_share_links l
      where l.contract_generation_id = generation.id and l.lead_id = generation.lead_id
        and l.storage_path = generation.pdf_storage_path) then
    raise exception 'The issuance of this PDF could not be verified. Review the Vault record.' using errcode = '23514';
  end if;

  select l.token into candidate.token
  from public.contract_share_links l
  where l.contract_generation_id = generation.id and l.lead_id = generation.lead_id
    and l.storage_path = generation.pdf_storage_path
  order by l.created_at, l.id
  limit 1;
  if candidate.token is null then
    insert into public.contract_share_links (contract_generation_id, lead_id, storage_path, created_by)
    values (generation.id, generation.lead_id, generation.pdf_storage_path, staff_key)
    returning token into candidate.token;
  end if;
  return candidate.token;
end;
$$;
