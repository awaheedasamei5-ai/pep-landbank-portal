-- Link future issuance logs to their exact PDF. Leave historical rows intact.
alter table public.contracts
  add column issued_generation_id uuid references public.contract_generations(id);

create index contracts_issued_generation_idx on public.contracts(issued_generation_id)
  where issued_generation_id is not null;

create function public.ensure_issued_contract_share_link(p_generation_id uuid)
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

  if exists (select 1 from public.contracts where issued_generation_id = generation.id) then
    if not exists (select 1 from public.contracts
      where issued_generation_id = generation.id and lead_id = generation.lead_id and voided_at is null) then
      raise exception 'The issuance log for this contract was removed.' using errcode = '23514';
    end if;
  elsif not exists (select 1 from public.contract_share_links l
     where l.contract_generation_id = generation.id and l.lead_id = generation.lead_id
       and l.storage_path = generation.pdf_storage_path)
    and generation.contract_request_id is null then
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

revoke all on function public.ensure_issued_contract_share_link(uuid) from public, anon, authenticated;
grant execute on function public.ensure_issued_contract_share_link(uuid) to authenticated;
