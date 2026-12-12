-- Separate reviewed person identity from evidence that a phone was controlled.
-- No identity backfill, scoring activation, provider changes or scheduled jobs.
begin;
alter table sve_sales_private.intake_config
  add column meter_visible boolean not null default true,
  add column meter_publication boolean not null default false;

create table sve_sales_private.reviewed_people (
  person_id uuid primary key default gen_random_uuid(),
  recorded_at timestamptz not null default now()
);
create table sve_sales_private.reviewed_person_links (
  id uuid primary key default gen_random_uuid(),
  recipient_key bytea not null check (octet_length(recipient_key)=32),
  person_id uuid references sve_sales_private.reviewed_people(person_id),
  state text not null check (state in ('verified','shared','pending','revoked')),
  effective_from timestamptz not null,
  effective_until timestamptz,
  reviewed_at timestamptz not null,
  check (effective_until is null or effective_until>effective_from),
  check (state<>'verified' or person_id is not null)
);
create index sve_person_link_lookup_idx on sve_sales_private.reviewed_person_links(recipient_key,effective_from);
create table sve_sales_private.closed_staff_meter (
  staff_id uuid not null,
  month_start date not null check (extract(day from month_start)=1),
  state text not null check (state in ('withheld','published')),
  category text,
  response_band text,
  finalized_at timestamptz not null default now(),
  primary key(staff_id, month_start),
  check (
    (state='withheld' and category is null and response_band is null) or
    (state='published' and category is not null and category in ('needs_attention','mixed','positive')
      and response_band is not null and response_band in ('12_19','20_29','30_49','50_plus'))
  )
);
alter table sve_sales_private.reviewed_people enable row level security;
alter table sve_sales_private.reviewed_person_links enable row level security;
alter table sve_sales_private.closed_staff_meter enable row level security;
revoke all on sve_sales_private.reviewed_people, sve_sales_private.reviewed_person_links,
  sve_sales_private.closed_staff_meter from public,anon,authenticated,service_role;

create function sve_sales_private.meter_category(p_mean numeric)
returns text language sql immutable strict set search_path=pg_catalog as $$
  select case when p_mean<=2.70 then 'needs_attention' when p_mean>=4.05 then 'positive' else 'mixed' end
$$;
revoke all on function sve_sales_private.meter_category(numeric) from public,anon,authenticated,service_role;

-- Service may finalize an already closed month, not assign identities or
-- read private rows. New evidence cannot recalculate a finalized projection.
create function sve_sales_private.finalize_staff_meter_month(p_staff_id uuid,p_month date,v_now timestamptz)
returns text language plpgsql set search_path=pg_catalog set row_security=off as $$
declare
  v_start timestamptz;
  v_end timestamptz;
  v_existing text;
  v_count integer;
  v_sum numeric;
  v_low text;
  v_high text;
  v_band text;
  v_state text:='withheld';
  v_category text;
begin
  if not exists(select 1 from sve_sales_private.intake_config where meter_publication) then return 'off'; end if;
  if p_staff_id is null or p_month is null or not isfinite(p_month) or p_month<date '2026-12-01'
    or extract(day from p_month)<>1
    or not exists(select 1 from public.profiles p where p.id=p_staff_id and p.active is true and p.role='agent')
  then return 'not_eligible'; end if;
  v_start:=p_month::timestamp at time zone 'Africa/Accra';
  v_end:=(p_month+interval '1 month') at time zone 'Africa/Accra';
  if v_now<v_end+interval '72 hours' then return 'not_closed'; end if;

  select m.state into v_existing from sve_sales_private.closed_staff_meter m
  where m.staff_id=p_staff_id and m.month_start=p_month;
  if v_existing is not null then return v_existing; end if;

  with identified as (
    select a.invite_id,a.submitted_at,a.rating, person.person_id
    from sve_sales_private.answers a
    join sve_sales_private.contact_versions c on c.version=a.contact_version and c.invite_id=a.invite_id
      and c.visit_id=a.visit_id and c.staff_profile_id=p_staff_id and c.confirmed_at<=a.submitted_at
    join sve_sales_private.verified_rating_recipients r on r.invite_id=a.invite_id
      and r.evidence_version=1 and r.verified_at>=a.submitted_at
    cross join lateral (
      select (array_agg(x.person_id order by x.id))[1] as person_id
      from sve_sales_private.reviewed_person_links x
      join sve_sales_private.reviewed_people p on p.person_id=x.person_id
      where x.recipient_key=r.recipient_key and x.effective_from<=a.submitted_at
        and (x.effective_until is null or a.submitted_at<x.effective_until)
        and x.state='verified' and x.reviewed_at<=a.submitted_at and p.recorded_at<=a.submitted_at
        and not exists (
          select 1 from sve_sales_private.reviewed_person_links other
          where other.id<>x.id and other.recipient_key=x.recipient_key and other.effective_from<=a.submitted_at
            and (other.effective_until is null or a.submitted_at<other.effective_until)
        )
      having count(*)=1
    ) person
    where a.submitted_at>=v_start and a.submitted_at<v_end
  ), first_per_person as (
    select distinct on(person_id) rating from identified order by person_id,submitted_at,invite_id
  )
  select count(*)::integer,coalesce(sum(rating),0)::numeric into v_count,v_sum from first_per_person;
  if v_count>=12 then
    -- Hold results near the edges, where one response could change a category.
    v_low:=sve_sales_private.meter_category(least((v_sum-4)/v_count,(v_sum-5)/(v_count-1),(v_sum+1)/(v_count+1)));
    v_high:=sve_sales_private.meter_category(greatest((v_sum+4)/v_count,(v_sum-1)/(v_count-1),(v_sum+5)/(v_count+1)));
    if v_low=v_high then
      v_category:=v_low;
      v_band:=case when v_count>=50 then '50_plus' when v_count>=30 then '30_49'
        when v_count>=20 then '20_29' else '12_19' end;
      v_state:='published';
    end if;
  end if;
  insert into sve_sales_private.closed_staff_meter (staff_id,month_start,state,category,response_band)
  values(p_staff_id,p_month,v_state,v_category,v_band)
  on conflict(staff_id,month_start) do nothing;
  return (select m.state from sve_sales_private.closed_staff_meter m
    where m.staff_id=p_staff_id and m.month_start=p_month);
end
$$;
revoke all on function sve_sales_private.finalize_staff_meter_month(uuid,date,timestamptz) from public,anon,authenticated,service_role;
create function public.finalize_sve_staff_meter_month(p_staff_id uuid,p_month date)
returns text language sql security definer set search_path=pg_catalog set row_security=off as $$
  select sve_sales_private.finalize_staff_meter_month(p_staff_id,p_month,statement_timestamp())
$$;
revoke all on function public.finalize_sve_staff_meter_month(uuid,date) from public,anon,authenticated,service_role;
grant execute on function public.finalize_sve_staff_meter_month(uuid,date) to service_role;

create function sve_sales_private.meter_display_month(v_now timestamptz)
returns date language sql stable set search_path=pg_catalog as $$
  select (m.local_month - case
    when v_now < (m.local_month::timestamp at time zone 'Africa/Accra')+interval '72 hours'
    then interval '2 months' else interval '1 month' end)::date
  from (select date_trunc('month',v_now at time zone 'Africa/Accra')::date as local_month) m
$$;
revoke all on function sve_sales_private.meter_display_month(timestamptz) from public,anon,authenticated,service_role;

-- Own Staff-only read. No IDs, raw ratings, remarks, or exact counts.
-- Withheld and missing both project the same neutral result.
create function sve_sales_private.read_personal_meter(v_now timestamptz)
returns jsonb language plpgsql stable set search_path=pg_catalog set row_security=off as $$
declare
  v_actor uuid:=auth.uid();
  v_month date;
  v_row sve_sales_private.closed_staff_meter%rowtype;
begin
  if v_actor is null or not exists(select 1 from public.profiles p where p.id=v_actor and p.active is true and p.role='agent')
    or not exists(select 1 from sve_sales_private.intake_config where meter_visible)
  then return jsonb_build_object('status','off'); end if;
  if not exists(select 1 from sve_sales_private.intake_config where meter_publication) then
    return jsonb_build_object('status','setup');
  end if;
  v_month:=sve_sales_private.meter_display_month(v_now);
  if v_month<date '2026-12-01' then
    return jsonb_build_object('status','collecting','month',date '2026-12-01');
  end if;
  select m.* into v_row from sve_sales_private.closed_staff_meter m
  where m.staff_id=v_actor and m.month_start=v_month and m.state='published'
    and exists(select 1 from sve_sales_private.intake_config where meter_publication);
  if not found then return jsonb_build_object('status','withheld','month',v_month); end if;
  return jsonb_build_object('status','published','month',v_month,
    'category',v_row.category,'responseBand',v_row.response_band);
end
$$;
revoke all on function sve_sales_private.read_personal_meter(timestamptz) from public,anon,authenticated,service_role;
create or replace function public.read_sve_personal_meter()
returns jsonb language sql stable security definer set search_path=pg_catalog set row_security=off as $$
  select sve_sales_private.read_personal_meter(statement_timestamp())
$$;
revoke all on function public.read_sve_personal_meter() from public,anon,authenticated,service_role;
grant execute on function public.read_sve_personal_meter() to authenticated;

create function sve_sales_private.read_management_meter(v_now timestamptz)
returns jsonb language plpgsql stable set search_path=pg_catalog set row_security=off as $$
declare
  v_month date;
  v_staff jsonb;
  v_publication boolean;
  v_closed boolean;
begin
  if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.active is true and p.role='manager') then
    raise exception 'Active Management access required' using errcode='42501';
  end if;
  select meter_publication into v_publication from sve_sales_private.intake_config where meter_visible;
  if not found then return jsonb_build_object('status','off'); end if;
  v_month:=sve_sales_private.meter_display_month(v_now);
  v_closed:=v_month>=date '2026-12-01';
  v_month:=greatest(v_month,date '2026-12-01');

  select coalesce(jsonb_agg(
    jsonb_build_object('staffKey',p.agent_key,'name',coalesce(nullif(btrim(p.name),''),p.agent_key),
      'status',case when s.staff_id is null then 'withheld' else 'published' end)
      || case when s.staff_id is null then '{}'::jsonb else
        jsonb_build_object('category',s.category,'responseBand',s.response_band) end
    order by lower(coalesce(nullif(btrim(p.name),''),p.agent_key)),p.agent_key),'[]'::jsonb)
  into v_staff
  from public.profiles p
  left join sve_sales_private.closed_staff_meter s
    on s.staff_id=p.id and s.month_start=v_month and s.state='published' and v_publication and v_closed
  where p.active is true and p.role='agent' and nullif(btrim(p.agent_key),'') is not null;

  return jsonb_build_object('status','ready','month',case when v_publication then v_month end,
    'monthClosed',v_publication and v_closed,'publicationEnabled',v_publication,'staff',v_staff);
end
$$;
revoke all on function sve_sales_private.read_management_meter(timestamptz) from public,anon,authenticated,service_role;
create or replace function public.read_sve_management_meter()
returns jsonb language sql stable security definer set search_path=pg_catalog set row_security=off as $$
  select sve_sales_private.read_management_meter(statement_timestamp())
$$;
revoke all on function public.read_sve_management_meter() from public,anon,authenticated,service_role;
grant execute on function public.read_sve_management_meter() to authenticated;
commit;
