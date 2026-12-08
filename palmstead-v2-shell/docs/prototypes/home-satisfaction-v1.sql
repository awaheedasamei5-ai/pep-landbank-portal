-- Prototype only. Do not apply to production as a migration before review.
begin;
create function public.home_satisfaction_v1()
returns jsonb
language plpgsql stable security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  actor_role text := public.my_role();
  actor_key text := public.my_key();
  home_scope text;
  until_day date := (current_timestamp at time zone 'Africa/Accra')::date;
  from_day date := until_day - 89;
  count_ratings integer;
  average_rating numeric;
  positive_share integer;
begin
  if auth.uid() is null or actor_role is null or actor_role not in ('manager','agent')
     or actor_key is null or btrim(actor_key) = '' or actor_key = 'company' then
    raise exception 'Home satisfaction unavailable' using errcode = '42501';
  end if;

  home_scope := case
    when actor_role = 'manager' and coalesce(public.has_permission('site_visits.view_all'), false)
    then 'company' else 'mine' end;

  -- A linked, submitted survey is the unit of measurement. Old unlinked
  -- entries, duplicate copies and out-of-range ratings cannot inflate it.
  -- Explicit own scope remains even if an ordinary staff actor has wider
  -- roster permissions. All three tables still enforce existing policies.
  with completed_ratings as (
    select distinct on (s.invite_id) s.overall_rating
    from public.site_visit_experience_submissions s
    join public.site_visit_experience_invites i on i.id = s.invite_id
    join public.site_visits v on v.id = i.site_visit_id
    where i.submitted_at is not null
      and v.deleted_at is null
      and (home_scope = 'company' or v.agent_key = actor_key)
      and s.created_at >= (from_day::timestamp at time zone 'Africa/Accra')
      and s.created_at <= current_timestamp
      and s.overall_rating between 1 and 5
    order by s.invite_id, s.created_at desc, s.id desc
  )
  select count(*)::integer,
    round(avg(overall_rating)::numeric, 1),
    round(100 * count(*) filter (where overall_rating >= 4)::numeric / nullif(count(*),0))::integer
  into count_ratings, average_rating, positive_share
  from completed_ratings;

  return jsonb_build_object(
    'format', 1,
    'scope', home_scope,
    'from', from_day,
    'through', until_day,
    'state', case when count_ratings = 0 then 'empty' when count_ratings < 5 then 'insufficient' else 'rated' end,
    'responses', case when count_ratings = 0 or count_ratings >= 5 then count_ratings end,
    'average', case when count_ratings >= 5 then average_rating end,
    'positivePercent', case when count_ratings >= 5 then positive_share end
  );
end;
$$;
revoke all on function public.home_satisfaction_v1() from public, anon, authenticated, service_role;
grant execute on function public.home_satisfaction_v1() to authenticated;
commit;
