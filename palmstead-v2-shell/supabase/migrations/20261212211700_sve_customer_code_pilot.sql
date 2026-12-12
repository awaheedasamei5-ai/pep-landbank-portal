-- Optional customer challenge admission. No provider, account or flag is enabled.
begin;
alter table sve_sales_private.intake_config add column customer_codes boolean not null default false;
create table sve_sales_private.customer_code_requests (
  id bigint generated always as identity primary key,
  recipient_key bytea not null check (octet_length(recipient_key)=32),
  reserved_at timestamptz not null
);
create index sve_customer_code_latest_idx on sve_sales_private.customer_code_requests(recipient_key,reserved_at desc);
create index sve_customer_code_global_idx on sve_sales_private.customer_code_requests(reserved_at desc);
alter table sve_sales_private.customer_code_requests enable row level security;
revoke all on sve_sales_private.customer_code_requests from public,anon,authenticated,service_role;
revoke all on sequence sve_sales_private.customer_code_requests_id_seq from public,anon,authenticated,service_role;

-- Private admission for the same-origin gateway only. No destinations, codes,
-- invite IDs or raw contact values are logged in the reservation ledger.
create function public.reserve_sve_customer_code(p_token text,p_capability text,p_version uuid,p_mobile text)
returns boolean language plpgsql security definer set search_path=pg_catalog set row_security=off as $$
declare
  v_now timestamptz:=clock_timestamp();
  v_key bytea;
  v_invite uuid;
begin
  if p_token is null or char_length(p_token) not between 16 and 128
    or p_capability is null or p_capability !~ '^[a-f0-9]{64}$'
    or p_version is null or p_mobile is null or p_mobile !~ '^233[25][0-9]{8}$'
    or not exists(select 1 from sve_sales_private.intake_config where enabled and verify_recipients and customer_codes)
  then return false; end if;

  v_key:=sve_sales_private.recipient_digest(p_mobile);
  select i.id into v_invite
  from public.site_visit_experience_invites i
  join lateral (
    select c.* from sve_sales_private.contact_versions c where c.invite_id=i.id order by c.ordinal desc limit 1
  ) c on c.version=p_version and c.recipient_route_key=v_key
    and c.capability_hash=sha256(convert_to(p_capability,'UTF8'))
    and c.confirmed_at>v_now-interval '14 days'
  join public.site_visits v on v.id=i.site_visit_id and v.id=c.visit_id and v.attended is true and v.deleted_at is null
    and v.visit_date <= (v_now at time zone 'Africa/Accra')::date
  join public.leads l on l.id=v.lead_id and l.id=c.lead_id and l.deleted_at is null
  join public.profiles sp on sp.id=c.staff_profile_id and sp.active is true and sp.role in ('agent','manager')
  where i.token=p_token and i.submitted_at is null and sve_sales_private.ghana_recipient_mobile(i.client_contact)=p_mobile
    and not exists(select 1 from public.site_visit_experience_invites j where j.id<>i.id and j.token=i.token)
    and not exists(select 1 from public.site_visit_experience_submissions s where s.invite_id=i.id)
    and not exists(select 1 from sve_sales_private.answers a where a.visit_id=v.id)
  for share of i;
  if v_invite is null or not exists (
    select 1 from public.client_portal_access cp
    join auth.users u on u.id=cp.auth_uid and u.deleted_at is null and u.is_anonymous is false
      and (u.banned_until is null or u.banned_until<=v_now) and u.phone_confirmed_at is not null
      and u.email_confirmed_at is null and nullif(btrim(u.email),'') is null
      and u.phone in (p_mobile,'+'||p_mobile)
    where sve_sales_private.ghana_recipient_mobile(cp.client_contact)=p_mobile
      and not exists(select 1 from public.client_portal_access other
        where other.id<>cp.id and sve_sales_private.ghana_recipient_mobile(other.client_contact)=p_mobile)
      and not exists(select 1 from public.profiles person where person.id=u.id)
  ) then return false; end if;

  -- Serialize the tiny pilot budget; a failed gateway send also consumes its
  -- reservation so retries cannot expand the budget. No unattended delivery.
  if not pg_try_advisory_xact_lock(hashtextextended('sve-customer-code-reservations-v1',0)) then return false; end if;
  v_now:=clock_timestamp();
  if not exists(select 1 from sve_sales_private.intake_config where enabled and verify_recipients and customer_codes)
    or exists(select 1 from sve_sales_private.customer_code_requests r
      where r.recipient_key=v_key and r.reserved_at>v_now-interval '90 seconds')
    or (select count(*) from sve_sales_private.customer_code_requests r
      where r.recipient_key=v_key and r.reserved_at>v_now-interval '1 hour')>=3
    or (select count(*) from sve_sales_private.customer_code_requests r
      where r.reserved_at>v_now-interval '24 hours')>=30
  then return false; end if;
  delete from sve_sales_private.customer_code_requests where reserved_at < v_now-interval '2 days';
  insert into sve_sales_private.customer_code_requests (recipient_key,reserved_at) values (v_key,v_now);
  return true;
end
$$;
revoke all on function public.reserve_sve_customer_code(text,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.reserve_sve_customer_code(text,text,uuid,text) to service_role;
commit;
