-- Opt-in endpoint for the saved visit detail screen. No backfill or change to
-- the existing Day Report attendance endpoint, table policies, or table grants.
create function public.set_site_visit_attendance_for_snapshot(
  p_site_visit_id uuid,
  p_attended boolean,
  p_expected_date date,
  p_expected_time text,
  p_expected_agent text,
  p_expected_attended boolean
)
returns text
language plpgsql
security invoker
set search_path = ''
set lock_timeout = '4s'
as $$
declare
  actor_key text := public.my_key();
  actor_role text := public.my_role();
  live_visit record;
  now_ghana timestamp without time zone;
  slot_label text;
  parts text[];
  slot_time time without time zone;
begin
  if actor_key is null or actor_role is null or p_site_visit_id is null
      or p_attended is null or p_expected_date is null or p_expected_agent is null then
    return 'unavailable';
  end if;

  -- Lock only the authenticated caller's RLS-visible visit. Any simultaneous
  -- reschedule, reassignment, cancellation or outcome write serializes here.
  select v.visit_date, v.visit_time, v.agent_key, v.attended into live_visit
    from public.site_visits v
    where v.id = p_site_visit_id
      and v.deleted_at is null
      and (v.agent_key = actor_key or actor_role = 'manager')
    for no key update;
  if not found then return 'unavailable'; end if;

  if live_visit.visit_date is distinct from p_expected_date
      or live_visit.visit_time is distinct from p_expected_time
      or live_visit.agent_key is distinct from p_expected_agent
      or live_visit.attended is distinct from p_expected_attended then
    return 'changed';
  end if;

  -- Read the server clock after obtaining the row lock, not at request start.
  now_ghana := pg_catalog.clock_timestamp() at time zone 'Africa/Accra';
  if now_ghana::date < live_visit.visit_date then return 'too_early'; end if;

  if not p_attended and now_ghana::date = live_visit.visit_date then
    -- Match the formats used by the screen: optional day label, AM/PM,
    -- 24-hour HH:MM, or 24-hour HH:MM:SS. Unknown times are treated as untimed.
    if pg_catalog.length(live_visit.visit_time) <= 80 then
      slot_label := pg_catalog.regexp_replace(
        pg_catalog.btrim(live_visit.visit_time),
        '^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)[[:space:]]+', '', 'i'
      );
      parts := pg_catalog.regexp_match(slot_label, '^(1[0-2]|0?[1-9]):([0-5][0-9])[[:space:]]*([ap]m)$', 'i');
      if parts is not null then
        slot_time := pg_catalog.make_time(
          (parts[1]::int % 12) + case when pg_catalog.lower(parts[3]) = 'pm' then 12 else 0 end,
          parts[2]::int, 0
        );
      else
        parts := pg_catalog.regexp_match(slot_label, '^([01]?[0-9]|2[0-3]):([0-5][0-9])(?::([0-5][0-9]))?$');
        if parts is not null then
          slot_time := pg_catalog.make_time(parts[1]::int, parts[2]::int, coalesce(parts[3]::int, 0));
        end if;
      end if;
    end if;
    if slot_time is null or now_ghana::time < slot_time then return 'too_early'; end if;
  end if;

  update public.site_visits v set attended = p_attended
    where v.id = p_site_visit_id and v.deleted_at is null;
  if not found then return 'unavailable'; end if;
  return 'saved';
end;
$$;

revoke all on function public.set_site_visit_attendance_for_snapshot(uuid, boolean, date, text, text, boolean)
  from public, anon;
grant execute on function public.set_site_visit_attendance_for_snapshot(uuid, boolean, date, text, text, boolean)
  to authenticated;
