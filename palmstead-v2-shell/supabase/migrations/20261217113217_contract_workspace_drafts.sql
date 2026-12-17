-- Private new-contract workspace, not an issued contract. Do not add this
-- table to Realtime; lists can query metadata without fetching the payload.
create table public.contract_workspace_drafts (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null default auth.uid(),
  lead_id uuid references public.leads(id) on delete cascade,
  title text not null default 'Contract draft' check (title = 'Contract draft'),
  payload jsonb not null check (
    jsonb_typeof(payload) = 'object'
    and octet_length(payload::text) <= 65536
    and not jsonb_path_exists(payload, '$.* ? (@.type() != "string")')
  ),
  updated_at timestamptz not null default clock_timestamp()
);
create index contract_workspace_drafts_owner_updated_idx
  on public.contract_workspace_drafts (owner_user_id, updated_at desc);
alter table public.contract_workspace_drafts enable row level security;
alter table public.contract_workspace_drafts force row level security;
revoke all on table public.contract_workspace_drafts from public, anon, authenticated;
grant select (id, lead_id, title, payload, updated_at), delete
  on table public.contract_workspace_drafts to authenticated;
grant insert (id, lead_id, payload), update (payload)
  on table public.contract_workspace_drafts to authenticated;

-- Owners must still have generation permission and, for linked drafts, access
-- to the non-archived client under the existing Leads SELECT policy.
create policy contract_workspace_drafts_owner on public.contract_workspace_drafts
  for all to authenticated using (
    owner_user_id = (select auth.uid()) and (select public.has_permission('contracts.generate'))
    and (lead_id is null or exists (
      select 1 from public.leads l where l.id = lead_id and l.deleted_at is null
    ))
  ) with check (
    owner_user_id = (select auth.uid()) and (select public.has_permission('contracts.generate'))
    and (lead_id is null or exists (
      select 1 from public.leads l where l.id = lead_id and l.deleted_at is null
    ))
  );

create function public.stamp_contract_workspace_draft()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
  return new;
end
$$;
revoke all on function public.stamp_contract_workspace_draft() from public, anon, authenticated;
create trigger stamp_contract_workspace_draft
  before update on public.contract_workspace_drafts
  for each row execute function public.stamp_contract_workspace_draft();

create function public.save_contract_workspace_draft(
  p_id uuid, p_expected_at timestamptz, p_lead_id uuid, p_payload jsonb
)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  saved jsonb;
begin
  if auth.uid() is null or not coalesce(public.has_permission('contracts.generate'), false) then
    raise exception 'Contract draft access was not verified' using errcode = '42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object'
     or octet_length(p_payload::text) > 65536
     or jsonb_path_exists(p_payload, '$.* ? (@.type() != "string")') then
    raise exception 'Invalid contract draft payload' using errcode = '22023';
  end if;
  if p_id is null and p_expected_at is not null then
    raise exception 'A draft revision requires an existing draft' using errcode = '22023';
  end if;
  if p_expected_at is null then
    -- A blank id starts an independent draft. An existing legacy id may be
    -- adopted only by its actual owner with the same linked client. Legacy
    -- rows remain untouched until explicit owner cleanup after issuance.
    if p_id is not null and not exists (
      select 1 from public.contract_drafts d
        where d.id = p_id and d.created_by = public.my_key()
          and d.lead_id is not distinct from p_lead_id
    ) then
      raise exception 'Contract draft access was not verified' using errcode = '42501';
    end if;
    insert into public.contract_workspace_drafts as d (id, lead_id, payload)
      values (coalesce(p_id, gen_random_uuid()), p_lead_id, p_payload)
      returning jsonb_build_object('id', id, 'lead_id', lead_id, 'title', title,
        'payload', payload, 'updated_at', updated_at) into saved;
  else
    -- The expected timestamp is the exact opaque revision returned by the
    -- database, not a client clock value. Row lock/recheck prevents lost edits.
    update public.contract_workspace_drafts
      set payload = p_payload
      where id = p_id and lead_id is not distinct from p_lead_id and updated_at = p_expected_at
      returning jsonb_build_object('id', id, 'lead_id', lead_id, 'title', title,
        'payload', payload, 'updated_at', updated_at) into saved;
  end if;
  if saved is null then
    raise exception 'Contract draft changed or became unavailable' using errcode = '40001';
  end if;
  return saved;
exception when unique_violation then
  raise exception 'Contract draft changed or became unavailable' using errcode = '40001';
end
$$;
revoke all on function public.save_contract_workspace_draft(uuid, timestamptz, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_contract_workspace_draft(uuid, timestamptz, uuid, jsonb) to authenticated;
