begin;
-- Narrow read model: use the active Management profile, not client role flags.
create function public.get_ghana_holiday_sync_status()
returns jsonb
language plpgsql
stable security definer
set search_path=''
set row_security=off
as $$
declare
  v_today date := (now() at time zone 'Africa/Accra')::date;
  v_year integer := extract(year from v_today)::integer;
begin
  if not exists (
    select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and p.role='manager'
  ) then
    raise exception 'Only active Management can review holiday sync' using errcode='42501';
  end if;

  return (
    with future_dates as (
      select distinct on (holiday_key,observed_date)
        holiday_key,label,observed_date,source_url,state,decision_reason
      from public.ghana_holiday_evidence
      where observed_date>=v_today and observed_date<pg_catalog.make_date(v_year+2,1,1)
      order by holiday_key,observed_date,
        case state when 'review' then 0 when 'applied' then 1 when 'already_configured' then 2 else 3 end,
        received_at desc,id
    ), upcoming as (
      select * from future_dates where state in ('review','staged')
      order by (state='review') desc,observed_date,holiday_key limit 12
    )
    select jsonb_build_object(
      'activation_enabled', coalesce((select activation_enabled from public.ghana_holiday_sync_settings where id), false),
      'checked_years', coalesce((
        select jsonb_agg(jsonb_build_object('year', years.y, 'status', coalesce(s.last_status,'not_checked'),
          'last_checked_at', s.last_checked_at, 'last_verified_at', s.last_verified_at,
          'check_due', s.last_checked_at is not null and s.last_checked_at<now()-interval '36 hours') order by years.y)
        from (values (v_year),(v_year+1)) years(y)
        left join public.ghana_holiday_sync_year s on s.year=years.y
      ), '[]'::jsonb),
      'awaiting_review', (select count(*) from future_dates where state='review'),
      'staged', (select count(*) from future_dates where state='staged'),
      'items', coalesce((select jsonb_agg(jsonb_build_object(
        'name', label, 'observed_date', observed_date, 'source_url', source_url,
        'status', state, 'reason', decision_reason
      ) order by (state='review') desc, observed_date, holiday_key) from upcoming), '[]'::jsonb)
    )
  );
end
$$;
revoke all on function public.get_ghana_holiday_sync_status() from public, anon, authenticated, service_role;
grant execute on function public.get_ghana_holiday_sync_status() to authenticated;
commit;
