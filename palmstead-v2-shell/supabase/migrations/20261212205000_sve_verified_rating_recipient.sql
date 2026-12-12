-- Preserve optional survey intake. Only a separately proven recipient can
-- qualify a rating for later publication. This migration activates neither.
begin;
alter table sve_sales_private.intake_config
  add column verify_recipients boolean not null default false;

create table sve_sales_private.recipient_key_material (
  singleton boolean primary key check (singleton),
  pepper bytea not null check (octet_length(pepper) = 32)
);
insert into sve_sales_private.recipient_key_material values (true, extensions.gen_random_bytes(32));
alter table sve_sales_private.recipient_key_material enable row level security;
revoke all on sve_sales_private.recipient_key_material from public, anon, authenticated, service_role;

create table sve_sales_private.verified_rating_recipients (
  invite_id uuid primary key references sve_sales_private.answers(invite_id) on delete cascade,
  recipient_key bytea not null check (octet_length(recipient_key) = 32),
  verified_at timestamptz not null,
  evidence_version smallint not null default 1 check (evidence_version = 1)
);
alter table sve_sales_private.verified_rating_recipients enable row level security;
revoke all on sve_sales_private.verified_rating_recipients from public, anon, authenticated, service_role;

create function sve_sales_private.ghana_recipient_mobile(p_value text)
returns text language sql immutable strict set search_path = pg_catalog as $$
  select case when x.digits ~ '^0[25][0-9]{8}$' then '233' || substring(x.digits from 2)
    when x.digits ~ '^233[25][0-9]{8}$' then x.digits
    when x.digits ~ '^00233[25][0-9]{8}$' then substring(x.digits from 3)
    else null end
  from (select regexp_replace(p_value,'[^0-9]','','g') as digits) x
  where char_length(p_value) <= 40 and p_value ~ '^[+0-9() .-]+$'
$$;
revoke all on function sve_sales_private.ghana_recipient_mobile(text) from public, anon, authenticated, service_role;

-- Bind every eligible version to the destination visible at confirmation.
-- The ordinary invite is mutable, so do not backfill older versions.
alter table sve_sales_private.contact_versions
  add column recipient_route_key bytea check (octet_length(recipient_route_key) = 32);

create function sve_sales_private.recipient_digest(p_mobile text)
returns bytea language sql stable strict set search_path = pg_catalog as $$
  select extensions.hmac(convert_to('palmstead-sve-recipient-v1:' || p_mobile,'UTF8'),k.pepper,'sha256')
  from sve_sales_private.recipient_key_material k where k.singleton
$$;
revoke all on function sve_sales_private.recipient_digest(text) from public, anon, authenticated, service_role;

create function sve_sales_private.pin_sales_recipient_route()
returns trigger language plpgsql security definer set search_path=pg_catalog set row_security=off as $$
declare v_mobile text;
begin
  if not exists(select 1 from sve_sales_private.intake_config where enabled and verify_recipients) then return new; end if;
  select sve_sales_private.ghana_recipient_mobile(i.client_contact) into v_mobile
  from public.site_visit_experience_invites i where i.id=new.invite_id and i.site_visit_id=new.visit_id;
  new.recipient_route_key:=sve_sales_private.recipient_digest(v_mobile);
  return new;
end
$$;
revoke all on function sve_sales_private.pin_sales_recipient_route() from public, anon, authenticated, service_role;
create trigger sve_pin_sales_recipient_route
before insert on sve_sales_private.contact_versions
for each row execute function sve_sales_private.pin_sales_recipient_route();

-- No client-supplied names, contact values, channel claims or account IDs
-- influence scoring eligibility. Lookup uses only the trusted invite,
-- its exact contact revision, the signed session, and Auth evidence.
create function sve_sales_private.capture_verified_rating_recipient()
returns trigger language plpgsql security definer set search_path = pg_catalog set row_security = off as $$
declare
  v_actor uuid := auth.uid();
  v_session_text text := auth.jwt() ->> 'session_id';
  v_session uuid;
  v_invite_mobile text;
  v_portal record;
  v_user record;
  v_expected_key bytea;
  v_confirmed_at timestamptz;
  v_now timestamptz := statement_timestamp();
  v_key bytea;
begin
  if not exists(select 1 from sve_sales_private.intake_config where enabled and verify_recipients)
     or v_actor is null
     or v_session_text is null or v_session_text !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
     or exists(select 1 from public.profiles p where p.id=v_actor) then
    return new;
  end if;
  v_session:=v_session_text::uuid;
  select sve_sales_private.ghana_recipient_mobile(i.client_contact), c.confirmed_at,c.recipient_route_key
    into v_invite_mobile,v_confirmed_at,v_expected_key
  from public.site_visit_experience_invites i
  join sve_sales_private.contact_versions c on c.invite_id=i.id and c.visit_id=i.site_visit_id
  where i.id=new.invite_id and c.version=new.contact_version and c.visit_id=new.visit_id;
  v_key:=sve_sales_private.recipient_digest(v_invite_mobile);
  if v_key is null or v_key is distinct from v_expected_key then return new; end if;

  if not exists (
    select 1 from auth.sessions s join auth.mfa_amr_claims a on a.session_id=s.id
    where s.id=v_session and s.user_id=v_actor and (s.not_after is null or s.not_after>v_now)
      and a.authentication_method='otp'
      and a.created_at>=greatest(v_confirmed_at,v_now-interval '15 minutes') and a.created_at<=v_now
  ) then return new; end if;

  select c.id into v_portal from public.client_portal_access c
  where c.auth_uid=v_actor and sve_sales_private.ghana_recipient_mobile(c.client_contact)=v_invite_mobile;
  if v_portal.id is null or exists (
    select 1 from public.client_portal_access other
    where other.id<>v_portal.id and sve_sales_private.ghana_recipient_mobile(other.client_contact)=v_invite_mobile
  ) then return new; end if;

  select u.id into v_user from auth.users u where u.id=v_actor and u.deleted_at is null
    and u.is_anonymous is false and (u.banned_until is null or u.banned_until<=v_now)
    and u.phone_confirmed_at is not null and sve_sales_private.ghana_recipient_mobile(u.phone)=v_invite_mobile
    -- A generic OTP proof doesn't say where it went. Do not qualify
    -- multi-channel accounts until an exact channel-specific proof exists.
    and u.email_confirmed_at is null and nullif(btrim(u.email),'') is null;
  if v_user.id is null then return new; end if;

  if v_key is not null then
    insert into sve_sales_private.verified_rating_recipients (invite_id,recipient_key,verified_at)
    values (new.invite_id,v_key,v_now);
  end if;
  return new;
end
$$;
revoke all on function sve_sales_private.capture_verified_rating_recipient() from public, anon, authenticated, service_role;
create trigger sve_capture_verified_rating_recipient
after insert on sve_sales_private.answers
for each row execute function sve_sales_private.capture_verified_rating_recipient();
commit;
