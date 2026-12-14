create table app_allocation_private.legacy_contract_issuance_reviews (
  generation_id uuid primary key references public.contract_generations(id),
  contract_id uuid unique not null references public.contracts(id),
  reviewed_by uuid not null,
  reason text not null check (char_length(reason) between 10 and 1000),
  reviewed_at timestamptz not null default now()
);
alter table app_allocation_private.legacy_contract_issuance_reviews enable row level security;
revoke all on app_allocation_private.legacy_contract_issuance_reviews from public, anon, authenticated;

create or replace function app_allocation_private.legacy_contract_issuance_needs_review(p_generation public.contract_generations)
returns boolean language sql stable set search_path = ''
as $$
  select exists (
    select 1 from public.contracts c
    where c.lead_id = p_generation.lead_id and c.issued_generation_id is null
      and c.voided_at is not null
      and (p_generation.generated_at is null or c.voided_at >= p_generation.generated_at)
  ) and not exists (
    select 1 from public.contracts c where c.issued_generation_id = p_generation.id
  ) and not exists (
    select 1 from app_allocation_private.legacy_contract_issuance_reviews r where r.generation_id = p_generation.id
  )
$$;

create or replace function app_allocation_private.contract_issuance_log_is_removed(p_generation_id uuid, p_lead_id uuid)
returns boolean language sql stable set search_path = ''
as $$
  select exists (
    select 1 from app_allocation_private.legacy_contract_issuance_reviews r
    join public.contracts c on c.id = r.contract_id
    where r.generation_id = p_generation_id and (c.voided_at is not null or c.lead_id is distinct from p_lead_id)
  ) or (
    exists (select 1 from public.contracts c where c.issued_generation_id = p_generation_id)
    and not exists (
      select 1 from public.contracts c
      where c.issued_generation_id = p_generation_id and c.lead_id = p_lead_id and c.voided_at is null
    )
  )
$$;

create function app_allocation_private.legacy_contract_review_candidates(p_generation_id uuid)
returns setof public.contracts language sql stable set search_path = ''
as $$
  select c.*
  from public.contract_generations g
  join public.leads l on l.id = g.lead_id
  join public.contracts c on c.lead_id = g.lead_id
  where g.id = p_generation_id and g.voided_at is null and l.deleted_at is null
    and app_allocation_private.legacy_contract_issuance_needs_review(g)
    and c.voided_at is null and c.issued_generation_id is null
    and exists (select 1 from storage.objects where bucket_id = 'contract-pdfs' and name = g.pdf_storage_path)
    and exists (select 1 from public.contract_share_links s
      where s.contract_generation_id = g.id and s.lead_id = g.lead_id and s.storage_path = g.pdf_storage_path)
    and not exists (select 1 from public.contract_share_links s
      where s.contract_id = c.id and (s.lead_id is distinct from g.lead_id or s.storage_path is distinct from g.pdf_storage_path))
    and not exists (select 1 from app_allocation_private.legacy_contract_issuance_reviews r where r.contract_id = c.id)
$$;
revoke all on function app_allocation_private.legacy_contract_review_candidates(uuid) from public, anon, authenticated;

create function public.list_legacy_contract_review_logs(p_generation_id uuid)
returns table(id uuid, created_at timestamptz, created_by_name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or public.my_role() is distinct from 'manager' then
    raise exception 'Only Management can review a blocked contract link.' using errcode = '42501';
  end if;
  return query select c.id, c.created_at, c.created_by_name
    from app_allocation_private.legacy_contract_review_candidates(p_generation_id) c
    order by c.created_at desc, c.id;
end;
$$;

create function public.review_legacy_contract_link(p_generation_id uuid, p_contract_id uuid, p_reason text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  reviewed_by uuid := auth.uid();
  review_reason text := btrim(coalesce(p_reason,''));
  token text;
begin
  if reviewed_by is null or public.my_role() is distinct from 'manager' then
    raise exception 'Only Management can review a blocked contract link.' using errcode = '42501';
  end if;
  if char_length(review_reason) not between 10 and 1000 then
    raise exception 'Record how you verified that this issuance log belongs to this PDF.' using errcode = '23514';
  end if;

  perform 1 from public.contract_generations g where g.id = p_generation_id for update;
  perform 1 from public.contracts c where c.id = p_contract_id for update;

  if not exists (
    select 1 from app_allocation_private.legacy_contract_issuance_reviews r
    where r.generation_id = p_generation_id and r.contract_id = p_contract_id
  ) then
    if not exists (
      select 1 from app_allocation_private.legacy_contract_review_candidates(p_generation_id) c where c.id = p_contract_id
    ) then
      raise exception 'This issuance log is no longer eligible for review.' using errcode = '23514';
    end if;
    insert into app_allocation_private.legacy_contract_issuance_reviews(generation_id,contract_id,reviewed_by,reason)
    values (p_generation_id,p_contract_id,reviewed_by,review_reason);
  end if;

  select s.token into token from public.contract_share_links s
  where s.contract_generation_id = p_generation_id
    and app_allocation_private.contract_link_is_deliverable(s)
    and exists (select 1 from storage.objects where bucket_id = 'contract-pdfs' and name = s.storage_path)
    and exists (select 1 from public.leads l where l.id = s.lead_id and l.deleted_at is null)
  order by s.created_at,s.id limit 1;
  if token is null then
    raise exception 'The contract still cannot be shared. Review the current allocation and Vault record.' using errcode = '23514';
  end if;
  return token;
end;
$$;

revoke all on function public.list_legacy_contract_review_logs(uuid) from public, anon, authenticated;
revoke all on function public.review_legacy_contract_link(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.list_legacy_contract_review_logs(uuid) to authenticated;
grant execute on function public.review_legacy_contract_link(uuid,uuid,text) to authenticated;
