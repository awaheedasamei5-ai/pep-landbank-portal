-- No historic edits or deduplication. If existing exact matches conflict,
-- the migration fails and historical records are left for Management review.
-- Bound the brief index-build lock rather than waiting behind active writers.
set local lock_timeout = '2s';
set local statement_timeout = '10s';

create schema app_site_visit_private;
revoke all on schema app_site_visit_private from public, anon, authenticated;

-- Private, immutable and pure: normalize the supported Ghana appointment
-- labels to the minute. An absent or unrecognized time is not a confirmed slot.
create function app_site_visit_private.company_slot_minute(p_time text)
returns integer
language sql
immutable strict security invoker
set search_path = ''
as $$
  select case
    when meridiem is not null then
      ((meridiem[1]::int % 12) + case when pg_catalog.lower(meridiem[3]) = 'pm' then 12 else 0 end) * 60 + meridiem[2]::int
    when clock24 is not null then clock24[1]::int * 60 + clock24[2]::int
    else null
  end
  from (
    select pg_catalog.regexp_match(label, '^(1[0-2]|0?[1-9]):([0-5][0-9])[[:space:]]*([ap]m)$', 'i') as meridiem,
           pg_catalog.regexp_match(label, '^([01]?[0-9]|2[0-3]):([0-5][0-9])(?::[0-5][0-9])?$') as clock24
    from (
      select pg_catalog.regexp_replace(pg_catalog.btrim(p_time),
        '^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)[[:space:]]+', '', 'i') as label
      where pg_catalog.length(p_time) <= 80
    ) t
  ) matches;
$$;

revoke all on function app_site_visit_private.company_slot_minute(text) from public, anon, authenticated;
-- The existing write roles only need to evaluate the index expression; no
-- schema USAGE is granted, and this schema is not exposed as a Data API RPC.
grant execute on function app_site_visit_private.company_slot_minute(text) to authenticated, service_role;

create unique index site_visits_company_lead_exact_slot_uidx
on public.site_visits (
  lead_id,
  visit_date,
  (pg_catalog.lower(pg_catalog.btrim(pg_catalog.regexp_replace(site, '[[:space:]]+', ' ', 'g')))),
  (app_site_visit_private.company_slot_minute(visit_time))
)
where client_pool = 'company'
  and lead_id is not null
  and visit_date is not null
  and site is not null
  and pg_catalog.btrim(site) <> ''
  and visit_time is not null
  and deleted_at is null
  and pg_catalog.lower(pg_catalog.btrim(coalesce(status, ''))) not in ('cancelled', 'canceled');
