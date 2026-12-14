-- Resolve delivery against the original issuance and current allocation.
-- No backfill is needed, and issued documents stay in the internal vault.
create function app_allocation_private.contract_link_is_deliverable(p_link public.contract_share_links)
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

  if generation.voided_at is not null then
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

create function app_allocation_private.guard_contract_link_delivery()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app_allocation_private.contract_link_is_deliverable(new) then
    raise exception 'This contract can no longer be shared. Review the issued contract and current allocation.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger contract_share_link_guard_delivery
before insert or update of contract_generation_id, contract_id, lead_id, storage_path
on public.contract_share_links
for each row execute function app_allocation_private.guard_contract_link_delivery();

create function public.resolve_deliverable_contract_link(p_token text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select link.storage_path
  from public.contract_share_links link
  where link.token = p_token and app_allocation_private.contract_link_is_deliverable(link)
$$;

revoke all on function app_allocation_private.contract_link_is_deliverable(public.contract_share_links) from public, anon, authenticated;
revoke all on function app_allocation_private.guard_contract_link_delivery() from public, anon, authenticated;
revoke all on function public.resolve_deliverable_contract_link(text) from public, anon, authenticated;
grant execute on function public.resolve_deliverable_contract_link(text) to service_role;
