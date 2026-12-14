-- Revocation closes only the verified replacement while preserving the audit trail.
alter table app_allocation_private.legacy_contract_link_replacements
  add column revoked_at timestamptz,
  add column revoked_by uuid,
  add column revocation_reason text,
  add constraint legacy_contract_replacement_revocation_complete check (
    (revoked_at is null and revoked_by is null and revocation_reason is null)
    or (revoked_at is not null and revoked_by is not null and revocation_reason is not null
      and char_length(revocation_reason) between 10 and 1000)
  );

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
      where r.generation_id = generation.id and r.token = p_link.token and r.revoked_at is null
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

create function public.get_legacy_contract_replacement_audit(p_generation_id uuid)
returns table(
  contract_id uuid, reviewed_at timestamptz, reason text,
  reviewed_by uuid, reviewer_name text, revoked_at timestamptz,
  revocation_reason text, revoked_by uuid, revoker_name text
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or public.my_role() is distinct from 'manager' then
    raise exception 'Only Management can view a replacement link review.' using errcode = '42501';
  end if;
  return query
    select r.contract_id, r.reviewed_at, r.reason, r.reviewed_by, reviewer.name,
           r.revoked_at, r.revocation_reason, r.revoked_by, revoker.name
    from app_allocation_private.legacy_contract_link_replacements r
    left join public.profiles reviewer on reviewer.id = r.reviewed_by
    left join public.profiles revoker on revoker.id = r.revoked_by
    where r.generation_id = p_generation_id;
end;
$$;

create function public.revoke_legacy_contract_replacement_link(p_generation_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  reviewer uuid := auth.uid();
  explanation text := btrim(coalesce(p_reason,''));
begin
  if reviewer is null or public.my_role() is distinct from 'manager' then
    raise exception 'Only Management can revoke a replacement contract link.' using errcode = '42501';
  end if;
  if char_length(explanation) not between 10 and 1000 then
    raise exception 'Record why the replacement link must be revoked.' using errcode = '23514';
  end if;
  perform 1 from public.contract_generations g where g.id = p_generation_id for update;
  update app_allocation_private.legacy_contract_link_replacements
    set revoked_at = now(), revoked_by = reviewer, revocation_reason = explanation
    where generation_id = p_generation_id and revoked_at is null;
  if not found and not exists (
    select 1 from app_allocation_private.legacy_contract_link_replacements r where r.generation_id = p_generation_id
  ) then
    raise exception 'This PDF does not have a replacement link.' using errcode = '23514';
  end if;
end;
$$;

revoke all on function public.get_legacy_contract_replacement_audit(uuid) from public, anon, authenticated;
revoke all on function public.revoke_legacy_contract_replacement_link(uuid,text) from public, anon, authenticated;
grant execute on function public.get_legacy_contract_replacement_audit(uuid) to authenticated;
grant execute on function public.revoke_legacy_contract_replacement_link(uuid,text) to authenticated;
