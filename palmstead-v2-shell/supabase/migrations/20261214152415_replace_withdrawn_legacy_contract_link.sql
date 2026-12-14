-- An exception applies only to the independently verified replacement token.
-- The old review stays withdrawn and its tokens stay blocked.
create table app_allocation_private.legacy_contract_link_replacements (
  generation_id uuid primary key references public.contract_generations(id),
  contract_id uuid unique not null references public.contracts(id),
  token text unique not null references public.contract_share_links(token) deferrable initially deferred,
  reviewed_by uuid not null,
  reason text not null check (char_length(reason) between 10 and 1000),
  reviewed_at timestamptz not null default now()
);
alter table app_allocation_private.legacy_contract_link_replacements enable row level security;
revoke all on app_allocation_private.legacy_contract_link_replacements from public, anon, authenticated;

create or replace function app_allocation_private.contract_link_is_deliverable(p_link public.contract_share_links)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  generation public.contract_generations;
  request public.contract_requests;
  verified_replacement boolean := false;
begin
  if p_link.contract_generation_id is not null then
    select * into generation from public.contract_generations where id = p_link.contract_generation_id;
    if not found or generation.lead_id is distinct from p_link.lead_id
      or generation.pdf_storage_path is distinct from p_link.storage_path then
      return false;
    end if;
    select exists (
      select 1 from app_allocation_private.legacy_contract_link_replacements r
      join public.contracts c on c.id = r.contract_id
      join public.leads l on l.id = c.lead_id
      join app_allocation_private.legacy_contract_issuance_reviews previous on previous.generation_id = r.generation_id
      where r.generation_id = generation.id and r.token = p_link.token
        and previous.withdrawn_at is not null and c.lead_id = generation.lead_id
        and c.voided_at is null and c.issued_generation_id is null and l.deleted_at is null
        and not exists (select 1 from public.contracts exact where exact.issued_generation_id = generation.id)
    ) into verified_replacement;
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
    or (not verified_replacement and app_allocation_private.contract_issuance_log_is_removed(generation.id, generation.lead_id)) then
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

create function app_allocation_private.legacy_contract_replacement_candidates(p_generation_id uuid)
returns setof public.contracts language sql stable set search_path = ''
as $$
  select c.*
  from public.contract_generations g
  join app_allocation_private.legacy_contract_issuance_reviews previous on previous.generation_id = g.id
  join public.leads l on l.id = g.lead_id
  join public.contracts c on c.lead_id = g.lead_id
  where g.id = p_generation_id and g.voided_at is null and l.deleted_at is null
    and previous.withdrawn_at is not null and c.voided_at is null and c.issued_generation_id is null
    and exists (select 1 from storage.objects where bucket_id = 'contract-pdfs' and name = g.pdf_storage_path)
    and not exists (select 1 from public.contracts exact where exact.issued_generation_id = g.id)
    and not exists (select 1 from public.contract_share_links s
      where s.contract_id = c.id and (s.lead_id is distinct from g.lead_id or s.storage_path is distinct from g.pdf_storage_path))
    and not exists (select 1 from app_allocation_private.legacy_contract_issuance_reviews other
      where other.contract_id = c.id and other.generation_id <> g.id)
    and not exists (select 1 from app_allocation_private.legacy_contract_link_replacements r
      where (r.generation_id = g.id and r.contract_id <> c.id)
         or (r.contract_id = c.id and r.generation_id <> g.id))
$$;
revoke all on function app_allocation_private.legacy_contract_replacement_candidates(uuid) from public, anon, authenticated;

create function public.list_legacy_contract_replacement_logs(p_generation_id uuid)
returns table(id uuid, created_at timestamptz, created_by_name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or public.my_role() is distinct from 'manager' then
    raise exception 'Only Management can verify a replacement contract link.' using errcode = '42501';
  end if;
  return query select c.id, c.created_at, c.created_by_name
    from app_allocation_private.legacy_contract_replacement_candidates(p_generation_id) c
    order by c.created_at desc, c.id;
end;
$$;

create function public.replace_withdrawn_legacy_contract_link(p_generation_id uuid, p_contract_id uuid, p_reason text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  reviewer uuid := auth.uid();
  explanation text := btrim(coalesce(p_reason,''));
  generation public.contract_generations;
  replacement_token text;
begin
  if reviewer is null or public.my_role() is distinct from 'manager' then
    raise exception 'Only Management can verify a replacement contract link.' using errcode = '42501';
  end if;
  if char_length(explanation) not between 10 and 1000 then
    raise exception 'Record how you verified the replacement link against the issuance log.' using errcode = '23514';
  end if;

  select * into generation from public.contract_generations g where g.id = p_generation_id for update;
  perform 1 from public.contracts c where c.id = p_contract_id for update;
  if not exists (select 1 from app_allocation_private.legacy_contract_replacement_candidates(p_generation_id) c
    where c.id = p_contract_id) then
    raise exception 'This issuance log is no longer eligible for a replacement link.' using errcode = '23514';
  end if;

  select r.token into replacement_token from app_allocation_private.legacy_contract_link_replacements r
  where r.generation_id = p_generation_id and r.contract_id = p_contract_id;
  if replacement_token is null then
    replacement_token := left(replace(gen_random_uuid()::text || gen_random_uuid()::text,'-',''),48);
    insert into app_allocation_private.legacy_contract_link_replacements(generation_id,contract_id,token,reviewed_by,reason)
    values (p_generation_id,p_contract_id,replacement_token,reviewer,explanation);

    -- The regular share-link trigger still validates the allocation and PDF.
    insert into public.contract_share_links(contract_generation_id,lead_id,storage_path,token,created_by)
    values (p_generation_id,generation.lead_id,generation.pdf_storage_path,replacement_token,public.my_key());
  end if;
  if public.resolve_deliverable_contract_link(replacement_token) is distinct from generation.pdf_storage_path then
    raise exception 'The contract still cannot be shared. Review the current allocation and Vault record.' using errcode = '23514';
  end if;
  return replacement_token;
end;
$$;

revoke all on function public.list_legacy_contract_replacement_logs(uuid) from public, anon, authenticated;
revoke all on function public.replace_withdrawn_legacy_contract_link(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.list_legacy_contract_replacement_logs(uuid) to authenticated;
grant execute on function public.replace_withdrawn_legacy_contract_link(uuid,uuid,text) to authenticated;
