-- Separate optional sales feedback from the historically shared visit survey.
-- No backfill, public ratings, remarks export, or changes to invite sending.
create schema sve_sales_private;
revoke all on schema sve_sales_private from public, anon, authenticated, service_role;
create table sve_sales_private.intake_config (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
insert into sve_sales_private.intake_config (singleton) values (true);

create table sve_sales_private.contact_versions (
  ordinal bigint generated always as identity primary key,
  version uuid not null unique default pg_catalog.gen_random_uuid(),
  invite_id uuid not null references public.site_visit_experience_invites(id) on delete cascade,
  visit_id uuid not null,
  lead_id uuid not null,
  staff_profile_id uuid not null,
  confirmed_by uuid not null,
  confirmed_at timestamptz not null default now(),
  display_name text not null check (char_length(display_name) between 1 and 120),
  capability_hash bytea not null unique
);
create index sve_sales_contact_latest_idx on sve_sales_private.contact_versions(invite_id, ordinal desc);

create table sve_sales_private.answers (
  invite_id uuid primary key references public.site_visit_experience_invites(id) on delete cascade,
  visit_id uuid not null unique,
  contact_version uuid not null references sve_sales_private.contact_versions(version) on delete cascade,
  rating integer not null check (rating between 1 and 5),
  remarks text check (char_length(remarks) <= 1000),
  submitted_at timestamptz not null default now()
);
alter table sve_sales_private.intake_config enable row level security;
alter table sve_sales_private.contact_versions enable row level security;
alter table sve_sales_private.answers enable row level security;
revoke all on all tables in schema sve_sales_private from public, anon, authenticated, service_role;
revoke all on all sequences in schema sve_sales_private from public, anon, authenticated, service_role;

create function sve_sales_private.assert_manager()
returns uuid language plpgsql stable security definer set search_path = ''
as $$
declare actor uuid := auth.uid();
begin
  if actor is null or not exists (
    select 1 from public.profiles p where p.id = actor and p.active is true and p.role = 'manager'
  ) then
    raise exception 'Only active Management can confirm a sales contact.' using errcode = '42501';
  end if;
  return actor;
end $$;
revoke all on function sve_sales_private.assert_manager() from public, anon, authenticated;

-- Only selected active Management may use this invite-scoped picker.
create function public.sve_sales_contact_choices(p_invite_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  matched boolean;
  selected_id uuid;
begin
  perform sve_sales_private.assert_manager();
  if not exists (select 1 from sve_sales_private.intake_config c where c.enabled) then
    return jsonb_build_object('status', 'off');
  end if;
  select exists (
    select 1 from public.site_visit_experience_invites i
    join public.site_visits v on v.id=i.site_visit_id and v.deleted_at is null and v.attended is true and v.visit_date<=(now() at time zone 'Africa/Accra')::date
    join public.leads l on l.id=v.lead_id and l.deleted_at is null
    where i.id=p_invite_id and i.submitted_at is null and char_length(i.token) between 16 and 128
      and not exists (select 1 from public.site_visit_experience_invites j where j.token=i.token and j.id<>i.id)
      and not exists (select 1 from public.site_visit_experience_submissions s where s.invite_id=i.id)
      and not exists (select 1 from sve_sales_private.answers a where a.visit_id=v.id)
  ) into matched;
  if not matched then return jsonb_build_object('status', 'not_eligible'); end if;
  select cv.staff_profile_id into selected_id from sve_sales_private.contact_versions cv
  where cv.invite_id=p_invite_id order by cv.ordinal desc limit 1;
  return jsonb_build_object('status','ready','selectedId',selected_id,'staff',
    coalesce((
      select jsonb_agg(jsonb_build_object('id',p.id,'displayName',btrim(p.name),'staffKey',p.agent_key)
        order by btrim(p.name),p.agent_key)
      from public.profiles p
      where p.active is true and p.role in ('agent','manager') and nullif(btrim(p.agent_key),'') is not null
        and p.agent_key<>'company' and char_length(btrim(p.name)) between 1 and 120
    ),'[]'::jsonb));
end $$;
revoke all on function public.sve_sales_contact_choices(uuid) from public, anon, authenticated;
grant execute on function public.sve_sales_contact_choices(uuid) to authenticated;

-- The visit survey and sales rating are separate authorizations. Generate a
-- separate sales feedback capability, store only its hash,
-- and return it once for Management to deliberately copy to the customer.
create function public.sve_confirm_sales_contact(p_invite_id uuid, p_staff_profile_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := sve_sales_private.assert_manager();
  exact_visit_id uuid;
  selected_lead_id uuid;
  sales_name text;
  submitted timestamptz;
  capability text := replace(pg_catalog.gen_random_uuid()::text,'-','')
    || replace(pg_catalog.gen_random_uuid()::text,'-','');
begin
  if not exists (select 1 from sve_sales_private.intake_config c where c.enabled) then
    return jsonb_build_object('status','off');
  end if;

  select i.site_visit_id, i.submitted_at into exact_visit_id, submitted
  from public.site_visit_experience_invites i where i.id=p_invite_id and char_length(i.token) between 16 and 128
    and not exists (select 1 from public.site_visit_experience_invites j where j.token=i.token and j.id<>i.id)
  for update;
  if exact_visit_id is null or submitted is not null
    or exists (select 1 from public.site_visit_experience_submissions s where s.invite_id=p_invite_id)
    or exists (select 1 from sve_sales_private.answers a where a.visit_id=exact_visit_id) then
    return jsonb_build_object('status','not_eligible');
  end if;

  select l.id into selected_lead_id from public.site_visits v
  join public.leads l on l.id=v.lead_id and l.deleted_at is null
  where v.id=exact_visit_id and v.deleted_at is null and v.attended is true and v.visit_date<=(now() at time zone 'Africa/Accra')::date for share of v,l;
  if selected_lead_id is null then return jsonb_build_object('status','not_eligible'); end if;

  select btrim(p.name) into sales_name from public.profiles p
  where p.id=p_staff_profile_id and p.active is true and p.role in ('agent','manager')
    and nullif(btrim(p.agent_key),'') is not null and p.agent_key<>'company'
    and char_length(btrim(p.name)) between 1 and 120 for share;
  if sales_name is null then return jsonb_build_object('status','not_eligible'); end if;

  insert into sve_sales_private.contact_versions(invite_id,visit_id,lead_id,staff_profile_id,confirmed_by,display_name,capability_hash)
  values (p_invite_id,exact_visit_id,selected_lead_id,p_staff_profile_id,actor,sales_name,
    pg_catalog.sha256(pg_catalog.convert_to(capability,'UTF8')));
  return jsonb_build_object('status','confirmed','capability',capability);
end $$;
revoke all on function public.sve_confirm_sales_contact(uuid,uuid) from public, anon, authenticated;
grant execute on function public.sve_confirm_sales_contact(uuid,uuid) to authenticated;

-- Project only display name and the opaque revision. Never expose staff UUID,
-- profile details, score, remarks, raw capability, or any unmatched record.
create function public.get_sve_sales_contact(p_token text, p_capability text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('displayName',cv.display_name,'version',cv.version)
  from public.site_visit_experience_invites i
  join lateral (
    select x.* from sve_sales_private.contact_versions x
    where x.invite_id=i.id order by x.ordinal desc limit 1
  ) cv on cv.capability_hash=pg_catalog.sha256(pg_catalog.convert_to(p_capability,'UTF8'))
  join public.site_visits v on v.id=i.site_visit_id and v.id=cv.visit_id and v.deleted_at is null and v.attended is true and v.visit_date<=(now() at time zone 'Africa/Accra')::date
  join public.leads l on l.id=v.lead_id and l.id=cv.lead_id and l.deleted_at is null
  join public.profiles p on p.id=cv.staff_profile_id and p.active is true and p.role in ('agent','manager')
  where char_length(p_token) between 16 and 128 and p_capability ~ '^[a-f0-9]{64}$'
    and i.token=p_token and i.submitted_at is null
    and exists (select 1 from sve_sales_private.intake_config c where c.enabled)
    and not exists (select 1 from public.site_visit_experience_invites other where other.token=i.token and other.id<>i.id)
    and not exists (select 1 from public.site_visit_experience_submissions s where s.invite_id=i.id)
    and not exists (select 1 from sve_sales_private.answers a where a.visit_id=v.id);
$$;
revoke all on function public.get_sve_sales_contact(text,text) from public, anon, authenticated;
grant execute on function public.get_sve_sales_contact(text,text) to anon, authenticated;

-- The legacy survey's check-then-insert is not serialized. Guard the
-- original survey insert (including a customer who opts out) against racing
-- a confirmed rating on the same invite. Older unconfirmed invites keep
-- their old behavior. No notification logic changes.
create function sve_sales_private.guard_invite_submission()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare was_submitted timestamptz;
begin
  if new.invite_id is null or not exists (
    select 1 from sve_sales_private.intake_config c where c.enabled
  ) then return new; end if;
  select i.submitted_at into was_submitted from public.site_visit_experience_invites i
  where i.id=new.invite_id for update;
  if exists (select 1 from sve_sales_private.contact_versions cv where cv.invite_id=new.invite_id)
    and (was_submitted is not null or exists (
      select 1 from public.site_visit_experience_submissions s where s.invite_id=new.invite_id
    )) then
    raise exception 'sve_confirmed_invite_already_submitted' using errcode='23505';
  end if;
  return new;
end $$;
revoke all on function sve_sales_private.guard_invite_submission() from public, anon, authenticated;
create trigger sve_guard_confirmed_invite_submission
before insert on public.site_visit_experience_submissions
for each row execute function sve_sales_private.guard_invite_submission();

create function public.submit_site_visit_experience_with_sales_feedback(
  p_token text, p_full_name text, p_phone text, p_site_visited text, p_visit_date date,
  p_journey_rating text, p_site_manager_name text, p_relationship_rating integer,
  p_handling_feedback text, p_site_description_rating text, p_below_expectation_reason text,
  p_overall_rating integer, p_nps_score integer, p_improvement_suggestions text,
  p_purchase_intent text, p_additional_comments text, p_sales_capability text,
  p_sales_contact_version uuid, p_sales_rating integer, p_sales_remarks text
) returns text language plpgsql security definer set search_path = ''
as $$
declare
  i public.site_visit_experience_invites%rowtype;
  cv sve_sales_private.contact_versions%rowtype;
  legacy_result text;
begin
  if p_sales_rating is null or p_sales_rating not between 1 and 5
    or char_length(coalesce(p_sales_remarks,''))>1000 then
    return 'invalid_sales_feedback';
  end if;
  if p_token is null or char_length(p_token) not between 16 and 128
    or p_sales_capability is null or p_sales_capability !~ '^[a-f0-9]{64}$' then
    return 'sales_contact_changed';
  end if;
  if not exists (select 1 from sve_sales_private.intake_config c where c.enabled) then
    return 'sales_contact_changed';
  end if;

  select invite.* into i from public.site_visit_experience_invites invite
  where invite.token=p_token and not exists (
    select 1 from public.site_visit_experience_invites other where other.token=invite.token and other.id<>invite.id
  ) for update;
  if i.id is null then return 'not_found'; end if;

  select x.* into cv from sve_sales_private.contact_versions x
  where x.invite_id=i.id order by x.ordinal desc limit 1;
  if cv.version is null or cv.version is distinct from p_sales_contact_version
    or cv.capability_hash is distinct from pg_catalog.sha256(pg_catalog.convert_to(p_sales_capability,'UTF8')) then
    return 'sales_contact_changed';
  end if;
  if i.submitted_at is not null or exists (
    select 1 from public.site_visit_experience_submissions s where s.invite_id=i.id
  ) then return 'already_submitted'; end if;

  perform 1 from public.site_visits v
  join public.leads l on l.id=v.lead_id and l.id=cv.lead_id and l.deleted_at is null
  join public.profiles p on p.id=cv.staff_profile_id and p.active is true and p.role in ('agent','manager')
  where v.id=i.site_visit_id and v.id=cv.visit_id and v.deleted_at is null and v.attended is true and v.visit_date<=(now() at time zone 'Africa/Accra')::date
  for share of v,l,p;
  if not found then return 'sales_contact_changed'; end if;

  -- Reserve uniqueness across the visit before invoking the exact legacy
  -- routine. Any later failure rolls back the reservation, survey and its
  -- existing queued notifications together. No extra sender is introduced.
  begin
    insert into sve_sales_private.answers(invite_id,visit_id,contact_version,rating,remarks)
    values (i.id,cv.visit_id,cv.version,p_sales_rating,nullif(btrim(p_sales_remarks),''));
  exception when unique_violation then
    return 'already_submitted';
  end;
  legacy_result := public.submit_site_visit_experience(
    p_token,p_full_name,p_phone,p_site_visited,p_visit_date,p_journey_rating,p_site_manager_name,
    p_relationship_rating,p_handling_feedback,p_site_description_rating,p_below_expectation_reason,
    p_overall_rating,p_nps_score,p_improvement_suggestions,p_purchase_intent,p_additional_comments
  );
  if legacy_result is distinct from 'ok'
    or not exists (select 1 from public.site_visit_experience_invites x where x.id=i.id and x.submitted_at is not null)
    or not exists (select 1 from public.site_visit_experience_submissions s where s.invite_id=i.id) then
    raise exception 'sve_sales_base_submission_not_confirmed';
  end if;
  return 'ok';
end $$;
revoke all on function public.submit_site_visit_experience_with_sales_feedback(
  text,text,text,text,date,text,text,integer,text,text,text,integer,integer,text,text,text,text,uuid,integer,text
) from public, anon, authenticated;
grant execute on function public.submit_site_visit_experience_with_sales_feedback(
  text,text,text,text,date,text,text,integer,text,text,text,integer,integer,text,text,text,text,uuid,integer,text
) to anon, authenticated;
