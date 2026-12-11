begin;
create table public.ghana_holiday_sync_settings (
  id boolean primary key default true check (id),
  activation_enabled boolean not null default false
);
insert into public.ghana_holiday_sync_settings(id) values (true);
alter table public.ghana_holiday_sync_settings enable row level security;
revoke all on public.ghana_holiday_sync_settings from public, anon, authenticated, service_role;

create table public.ghana_holiday_sync_year (
  year integer primary key check (year between 2000 and 2100),
  last_checked_at timestamptz not null,
  last_status text not null check (last_status in ('verified', 'unavailable')),
  last_verified_at timestamptz,
  last_verified_digest text check (last_verified_digest ~ '^[a-f0-9]{64}$'),
  staged_count integer not null default 0,
  applied_count integer not null default 0,
  review_count integer not null default 0
);
alter table public.ghana_holiday_sync_year enable row level security;
revoke all on public.ghana_holiday_sync_year from public, anon, authenticated, service_role;
grant select on public.ghana_holiday_sync_year to service_role;

-- Worker transaction: register the entire batch before any effective dates.
-- Promotion is explicitly opt-in and remains off for the first hosted pilot.
create function public.sync_verified_ghana_calendar(
  p_year integer, p_checked_at timestamptz, p_candidates jsonb,
  p_digest text default null, p_apply boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path=''
set row_security=off
as $$
declare
  v_today date := (now() at time zone 'Africa/Accra')::date;
  v_count integer := 0;
  v_applied integer := 0;
  v_review integer := 0;
  v_prev public.ghana_holiday_sync_year%rowtype;
  v_row record;
  v_result text;
begin
  if p_year is null or p_year not between extract(year from v_today)::integer and extract(year from v_today)::integer+1
     or p_checked_at is null or p_checked_at > clock_timestamp() + interval '5 minutes' or p_apply is null then
    raise exception 'Invalid holiday sync window' using errcode='22023';
  end if;
  -- Same lock domain across adjacent years so two workers cannot interleave
  -- staging and activation. Lock order is always this then closure table.
  perform pg_catalog.pg_advisory_xact_lock(84061211, 1);
  if p_apply and not exists (select 1 from public.ghana_holiday_sync_settings where id and activation_enabled) then
    raise exception 'Holiday activation is paused' using errcode='55000';
  end if;
  select * into v_prev from public.ghana_holiday_sync_year where year=p_year;
  if found and v_prev.last_checked_at >= p_checked_at then
    return jsonb_build_object('status','ignored','reason','older_or_repeated_attempt');
  end if;

  if p_candidates is null then
    if p_digest is not null then raise exception 'Unavailable source cannot publish a revision' using errcode='22023'; end if;
    insert into public.ghana_holiday_sync_year(year,last_checked_at,last_status)
      values(p_year,p_checked_at,'unavailable')
    on conflict(year) do update set last_checked_at=excluded.last_checked_at,last_status=excluded.last_status;
    return jsonb_build_object('status','unavailable','applied',0,'retained_revision',v_prev.last_verified_digest);
  end if;
  if jsonb_typeof(p_candidates) <> 'array' or jsonb_array_length(p_candidates) not between 1 and 60
     or p_digest is null or p_digest !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid verified holiday batch' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_candidates) as x(holiday_key text,label text,observed_date date,source_url text,source_sha256 text)
    where x.holiday_key is null or x.label is null or x.observed_date is null or x.source_url is null
      or x.source_sha256 is null or extract(year from x.observed_date)::integer<>p_year
  ) then raise exception 'Holiday evidence missing or from another year' using errcode='22023'; end if;

  insert into public.ghana_holiday_evidence(holiday_key,label,observed_date,source_url,source_sha256)
    select distinct x.holiday_key,x.label,x.observed_date,x.source_url,x.source_sha256
    from jsonb_to_recordset(p_candidates) as x(holiday_key text,label text,observed_date date,source_url text,source_sha256 text)
  on conflict (holiday_key,observed_date,source_url,source_sha256) do nothing;
  get diagnostics v_count=row_count;

  if p_apply then
    for v_row in
      select distinct e.id,e.observed_date from public.ghana_holiday_evidence e
        join jsonb_to_recordset(p_candidates) as x(holiday_key text,observed_date date,source_url text,source_sha256 text)
          on (e.holiday_key,e.observed_date,e.source_url,e.source_sha256)=(x.holiday_key,x.observed_date,x.source_url,x.source_sha256)
      where e.state='staged' and e.observed_date>=v_today order by e.observed_date,e.id
    loop
      v_result:=public.activate_verified_ghana_holiday(v_row.id);
      if v_result='applied' then v_applied:=v_applied+1; end if;
      if v_result='review' then v_review:=v_review+1; end if;
    end loop;
  end if;

  insert into public.ghana_holiday_sync_year(year,last_checked_at,last_status,last_verified_at,last_verified_digest,staged_count,applied_count,review_count)
    values(p_year,p_checked_at,'verified',p_checked_at,p_digest,v_count,v_applied,v_review)
  on conflict(year) do update set last_checked_at=excluded.last_checked_at,last_status=excluded.last_status,
    last_verified_at=excluded.last_verified_at,last_verified_digest=excluded.last_verified_digest,
    staged_count=excluded.staged_count,applied_count=excluded.applied_count,review_count=excluded.review_count;
  return jsonb_build_object('status','verified','staged',v_count,'applied',v_applied,'review',v_review);
end
$$;
revoke all on function public.sync_verified_ghana_calendar(integer,timestamptz,jsonb,text,boolean) from public, anon, authenticated, service_role;
grant execute on function public.sync_verified_ghana_calendar(integer,timestamptz,jsonb,text,boolean) to service_role;
-- Day-to-day worker has only one entry point. The single-row function remains
-- available to the batch definer, not directly to a service client.
revoke execute on function public.activate_verified_ghana_holiday(uuid) from service_role;
revoke insert on public.ghana_holiday_evidence from service_role;
revoke insert (holiday_key,label,observed_date,source_url,source_sha256) on public.ghana_holiday_evidence from service_role;
commit;
