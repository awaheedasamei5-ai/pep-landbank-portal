-- Disabled by default: do not populate pilot_access until a fictional-record test is ready.
begin;
set local lock_timeout = '1200ms';
create schema app_quotation_private;
revoke all on schema app_quotation_private from public, anon, authenticated, service_role;

-- The first live test must be isolated to explicit Management/client pairs.
-- No rows means off, even if the browser flag has been enabled.
create table app_quotation_private.pilot_access (
  manager_id uuid not null,
  lead_id uuid not null,
  primary key (manager_id, lead_id)
);
alter table app_quotation_private.pilot_access enable row level security;
revoke all on app_quotation_private.pilot_access from public, anon, authenticated, service_role;

-- PostgreSQL holds only lineage, not PDF bytes. No TTL cleanup yet: retain
-- pending lineage on purpose rather than allowing an orphan to be reused.
create table app_quotation_private.versions (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete restrict,
  owner_at_archive text not null,
  source_lead_version bigint not null check (source_lead_version >= 0),
  reserved_at timestamptz not null default transaction_timestamp(),
  archived_by uuid not null,
  request_id uuid not null,
  content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  byte_length integer not null check (byte_length between 8 and 2097152),
  object_id uuid unique,
  version_no integer check (version_no between 1 and 50),
  archived_at timestamptz,
  unique (lead_id, version_no),
  unique (archived_by, lead_id, request_id),
  check ((object_id is null and version_no is null and archived_at is null)
      or (object_id is not null and version_no is not null and archived_at is not null))
);
alter table app_quotation_private.versions enable row level security;
revoke all on app_quotation_private.versions from public, anon, authenticated, service_role;

create function app_quotation_private.is_pilot_manager(actor uuid, target_lead uuid)
returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select exists (select 1 from public.profiles p where p.id = actor and p.active is true and p.role = 'manager'
    and nullif(btrim(p.agent_key), '') is not null and p.agent_key <> 'company'
    and exists (select 1 from app_quotation_private.pilot_access access
      where access.manager_id = p.id and access.lead_id = target_lead))
$$;
revoke all on function app_quotation_private.is_pilot_manager(uuid, uuid) from public, anon, authenticated, service_role;

create function public.reserve_pipeline_quotation_original(
  p_lead_id uuid, p_expected_actor_id uuid, p_expected_owner text,
  p_source_lead_version bigint, p_request_id uuid, p_content_sha256 text, p_byte_length integer
) returns table(archive_id uuid)
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  actor uuid := p_expected_actor_id;
  current_owner text;
  current_version bigint;
  v app_quotation_private.versions%rowtype;
begin
  perform 1 from public.profiles p where p.id = actor and p.active is true and p.role = 'manager'
    and nullif(btrim(p.agent_key), '') is not null and p.agent_key <> 'company'
  for share;
  if not found then raise exception 'Quotation archive access is not available' using errcode = '42501'; end if;
  perform 1 from app_quotation_private.pilot_access a
    where a.manager_id = actor and a.lead_id = p_lead_id for share;
  if not found then raise exception 'Quotation archive access is not available' using errcode = '42501'; end if;
  select l.agent_key, l.version into current_owner, current_version
  from public.leads l where l.id = p_lead_id and l.deleted_at is null and nullif(btrim(l.agent_key), '') is not null
  for update;
  if not found then raise exception 'Quotation archive access is not available' using errcode = '42501'; end if;
  if p_expected_owner is distinct from current_owner or p_source_lead_version is null or p_source_lead_version < 0
    or p_request_id is null or p_content_sha256 is null or p_content_sha256 !~ '^[0-9a-f]{64}$'
    or p_byte_length is null or p_byte_length not between 8 and 2097152 then
    raise exception 'Current lead and archive request could not be verified' using errcode = '22023';
  end if;
  select r.* into v from app_quotation_private.versions r
    where r.lead_id = p_lead_id and r.archived_by = actor and r.request_id = p_request_id;
  if found then
    if v.source_lead_version is distinct from p_source_lead_version or v.content_sha256 <> p_content_sha256
      or v.byte_length <> p_byte_length or v.owner_at_archive <> current_owner
      or (v.object_id is null and current_version is distinct from v.source_lead_version) then
      raise exception 'Archive reservation no longer matches the current lead or draft' using errcode = '22023';
    end if;
  else
    if current_version is distinct from p_source_lead_version then
      raise exception 'Lead changed before reservation' using errcode = '22023';
    end if;
    if (select count(*) from app_quotation_private.versions r where r.lead_id = p_lead_id) >= 50 then
      raise exception 'Quotation archive reservation limit reached' using errcode = '22023';
    end if;
    -- Include pending reservations in the budget. Lock globally only for new
    -- reservations so concurrent distinct-client saves cannot overrun it.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('palmstead.private-quotation.capacity', 0));
    if (select coalesce(sum(r.byte_length), 0) from app_quotation_private.versions r) + p_byte_length > 33554432 then
      raise exception 'Private quotation archive allowance reached' using errcode = '54000';
    end if;
    insert into app_quotation_private.versions as r (
      lead_id, owner_at_archive, source_lead_version, archived_by, request_id, content_sha256, byte_length
    ) values (
      p_lead_id, current_owner, current_version, actor, p_request_id, p_content_sha256, p_byte_length
    ) returning r.* into v;
  end if;
  return query select v.id;
end;
$$;

-- Called only by trusted server code AFTER bounded readback from Storage.
-- Never accept the caller's expected SHA as evidence of durable bytes.
create function public.commit_pipeline_quotation_original(
  p_lead_id uuid, p_archive_id uuid, p_actor_id uuid, p_request_id uuid, p_readback_sha256 text, p_readback_bytes integer
) returns table (
  archive_id uuid, lead_id uuid, version_no integer, archived_at timestamptz,
  source_lead_version bigint, content_sha256 text, byte_length integer
)
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  current_owner text;
  current_version bigint;
  object_key uuid;
  v app_quotation_private.versions%rowtype;
begin
  perform 1 from public.profiles p where p.id = p_actor_id and p.active is true and p.role = 'manager'
    and nullif(btrim(p.agent_key), '') is not null and p.agent_key <> 'company'
  for share;
  if not found then raise exception 'Quotation archive access changed' using errcode = '42501'; end if;
  perform 1 from app_quotation_private.pilot_access a
    where a.manager_id = p_actor_id and a.lead_id = p_lead_id for share;
  if not found then raise exception 'Quotation archive access changed' using errcode = '42501'; end if;
  select l.agent_key, l.version into current_owner, current_version from public.leads l
    where l.id = p_lead_id and l.deleted_at is null and nullif(btrim(l.agent_key), '') is not null
    for update;
  if not found then raise exception 'Quotation archive access changed' using errcode = '42501'; end if;
  select r.* into v from app_quotation_private.versions r
    where r.id = p_archive_id and r.lead_id = p_lead_id and r.archived_by = p_actor_id and r.request_id = p_request_id;
  if not found then raise exception 'Quotation archive reservation is unavailable' using errcode = '42501'; end if;
  if v.owner_at_archive is distinct from current_owner or v.content_sha256 is distinct from p_readback_sha256
    or v.byte_length is distinct from p_readback_bytes
    or (v.object_id is null and current_version is distinct from v.source_lead_version) then
    raise exception 'Durable quotation bytes or lead revision could not be verified' using errcode = '22023';
  end if;
  select o.id into object_key from storage.objects o
    where o.bucket_id = 'pipeline-quotation-originals' and o.name = v.lead_id::text || '/' || v.id::text || '.pdf'
      and o.metadata ->> 'size' = v.byte_length::text
    for share;
  if not found or (v.object_id is not null and v.object_id is distinct from object_key) then
    raise exception 'Exact private Storage object could not be verified' using errcode = '22023';
  end if;
  if v.object_id is null then
    update app_quotation_private.versions r set object_id = object_key, archived_at = clock_timestamp(),
      version_no = (select coalesce(max(old.version_no), 0) + 1 from app_quotation_private.versions old where old.lead_id = p_lead_id)
      where r.id = v.id returning r.* into v;
  end if;
  return query select v.id, v.lead_id, v.version_no, v.archived_at, v.source_lead_version, v.content_sha256, v.byte_length;
end;
$$;

create function public.can_use_pipeline_quotation_pilot(p_lead_id uuid)
returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
  select app_quotation_private.is_pilot_manager(auth.uid(), p_lead_id)
     and exists (select 1 from public.leads l where l.id = p_lead_id
       and l.deleted_at is null and nullif(btrim(l.agent_key), '') is not null)
$$;
revoke all on function public.can_use_pipeline_quotation_pilot(uuid) from public, anon, authenticated, service_role;
grant execute on function public.can_use_pipeline_quotation_pilot(uuid) to authenticated;

create function public.list_pipeline_quotation_versions(p_lead_id uuid)
returns table (
  archive_id uuid, lead_id uuid, version_no integer, archived_at timestamptz,
  source_lead_version bigint, content_sha256 text, byte_length integer
)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp
as $$
begin
  if not app_quotation_private.is_pilot_manager(auth.uid(), p_lead_id) or not exists (
    select 1 from public.leads l where l.id = p_lead_id and l.deleted_at is null and nullif(btrim(l.agent_key), '') is not null
  ) then raise exception 'Quotation archive access is not available' using errcode = '42501'; end if;
  return query select v.id, v.lead_id, v.version_no, v.archived_at, v.source_lead_version, v.content_sha256, v.byte_length
    from app_quotation_private.versions v where v.lead_id = p_lead_id and v.object_id is not null order by v.version_no;
end;
$$;

-- Service-only exact identity lookup. The service calls this before and
-- after reading to bind delivery to an active Management actor and durable
-- version. No authenticated bucket SELECT that could also mint signed URLs.
create function public.lookup_pipeline_quotation_object(p_lead_id uuid, p_archive_id uuid, p_actor_id uuid)
returns table (
  archive_id uuid, lead_id uuid, version_no integer, archived_at timestamptz,
  source_lead_version bigint, content_sha256 text, byte_length integer, storage_object_id uuid
)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp
as $$
begin
  if not app_quotation_private.is_pilot_manager(p_actor_id, p_lead_id) then
    raise exception 'Quotation archive access is not available' using errcode = '42501';
  end if;
  return query select v.id, v.lead_id, v.version_no, v.archived_at, v.source_lead_version, v.content_sha256, v.byte_length, o.id
    from app_quotation_private.versions v join public.leads l on l.id = v.lead_id
      join storage.objects o on o.id = v.object_id and o.bucket_id = 'pipeline-quotation-originals'
        and o.name = v.lead_id::text || '/' || v.id::text || '.pdf' and o.metadata ->> 'size' = v.byte_length::text
    where v.id = p_archive_id and v.lead_id = p_lead_id and l.deleted_at is null and nullif(btrim(l.agent_key), '') is not null;
  if not found then raise exception 'Quotation archive access is not available' using errcode = '42501'; end if;
end;
$$;

-- Storage bucket provisioning follows this policy installation and uses the
-- Storage API, not direct writes to provider-owned catalog records.
create policy quotation_originals_select_guard on storage.objects as restrictive for select to authenticated, anon
  using (bucket_id <> 'pipeline-quotation-originals');
create policy quotation_originals_insert_guard on storage.objects as restrictive for insert to authenticated, anon
  with check (bucket_id <> 'pipeline-quotation-originals');
create policy quotation_originals_update_guard on storage.objects as restrictive for update to authenticated, anon
  using (bucket_id <> 'pipeline-quotation-originals') with check (bucket_id <> 'pipeline-quotation-originals');
create policy quotation_originals_delete_guard on storage.objects as restrictive for delete to authenticated, anon
  using (bucket_id <> 'pipeline-quotation-originals');

revoke all on function public.reserve_pipeline_quotation_original(uuid, uuid, text, bigint, uuid, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.commit_pipeline_quotation_original(uuid, uuid, uuid, uuid, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.list_pipeline_quotation_versions(uuid) from public, anon, authenticated, service_role;
revoke all on function public.lookup_pipeline_quotation_object(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.reserve_pipeline_quotation_original(uuid, uuid, text, bigint, uuid, text, integer) to service_role;
grant execute on function public.commit_pipeline_quotation_original(uuid, uuid, uuid, uuid, text, integer) to service_role;
grant execute on function public.list_pipeline_quotation_versions(uuid) to authenticated;
grant execute on function public.lookup_pipeline_quotation_object(uuid, uuid, uuid) to service_role;
commit;
