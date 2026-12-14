-- Keep the original decision and its evidence alongside the withdrawal.
alter table app_allocation_private.legacy_contract_issuance_reviews
  add column withdrawn_at timestamptz,
  add column withdrawn_by uuid,
  add column withdrawal_reason text,
  add constraint legacy_contract_review_withdrawal_complete check (
    (withdrawn_at is null and withdrawn_by is null and withdrawal_reason is null)
    or (withdrawn_at is not null and withdrawn_by is not null and withdrawal_reason is not null
      and char_length(withdrawal_reason) between 10 and 1000)
  );

create or replace function app_allocation_private.contract_issuance_log_is_removed(p_generation_id uuid, p_lead_id uuid)
returns boolean language sql stable set search_path = ''
as $$
  select exists (
    select 1 from app_allocation_private.legacy_contract_issuance_reviews r
    join public.contracts c on c.id = r.contract_id
    where r.generation_id = p_generation_id and (r.withdrawn_at is not null or c.voided_at is not null or c.lead_id is distinct from p_lead_id)
  ) or (
    exists (select 1 from public.contracts c where c.issued_generation_id = p_generation_id)
    and not exists (
      select 1 from public.contracts c
      where c.issued_generation_id = p_generation_id and c.lead_id = p_lead_id and c.voided_at is null
    )
  )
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
    raise exception 'The issuance log for this contract was removed or Management withdrew the link review.' using errcode = '23514';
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

create function public.get_legacy_contract_link_review(p_generation_id uuid)
returns table(reviewed_at timestamptz, reason text, withdrawn_at timestamptz, withdrawal_reason text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or public.my_role() is distinct from 'manager' then
    raise exception 'Only Management can view a contract link review.' using errcode = '42501';
  end if;
  return query select r.reviewed_at, r.reason, r.withdrawn_at, r.withdrawal_reason
  from app_allocation_private.legacy_contract_issuance_reviews r
  where r.generation_id = p_generation_id;
end;
$$;

create function public.withdraw_legacy_contract_link_review(p_generation_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  reviewer uuid := auth.uid();
  explanation text := btrim(coalesce(p_reason,''));
begin
  if reviewer is null or public.my_role() is distinct from 'manager' then
    raise exception 'Only Management can withdraw a contract link review.' using errcode = '42501';
  end if;
  if char_length(explanation) not between 10 and 1000 then
    raise exception 'Record why this contract link review must be withdrawn.' using errcode = '23514';
  end if;

  -- Serialize against the existing Management approval and staff recovery.
  perform 1 from public.contract_generations g where g.id = p_generation_id for update;
  update app_allocation_private.legacy_contract_issuance_reviews
  set withdrawn_at = now(), withdrawn_by = reviewer, withdrawal_reason = explanation
  where generation_id = p_generation_id and withdrawn_at is null;

  if not found and not exists (
    select 1 from app_allocation_private.legacy_contract_issuance_reviews r
    where r.generation_id = p_generation_id
  ) then
    raise exception 'This PDF does not have a recorded legacy link review.' using errcode = '23514';
  end if;
end;
$$;

revoke all on function public.get_legacy_contract_link_review(uuid) from public, anon, authenticated;
revoke all on function public.withdraw_legacy_contract_link_review(uuid,text) from public, anon, authenticated;
grant execute on function public.get_legacy_contract_link_review(uuid) to authenticated;
grant execute on function public.withdraw_legacy_contract_link_review(uuid,text) to authenticated;
