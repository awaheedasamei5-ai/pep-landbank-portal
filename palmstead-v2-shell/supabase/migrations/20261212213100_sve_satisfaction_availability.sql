-- Read-only entry points so Staff and Management can find the report while
-- customer verification and score publication are not live.
begin;
create function public.read_sve_personal_meter()
returns jsonb language sql stable security definer set search_path=pg_catalog set row_security=off as $$
  select jsonb_build_object('status', case when exists (
    select 1 from public.profiles p where p.id=auth.uid() and p.active is true and p.role='agent'
  ) then 'setup' else 'off' end)
$$;
revoke all on function public.read_sve_personal_meter() from public,anon,authenticated,service_role;
grant execute on function public.read_sve_personal_meter() to authenticated;

create function public.read_sve_management_meter()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog set row_security=off as $$
declare
  v_staff jsonb;
begin
  if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.active is true and p.role='manager') then
    raise exception 'Active Management access required' using errcode='42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'staffKey',p.agent_key,'name',coalesce(nullif(btrim(p.name),''),p.agent_key),'status','withheld')
    order by lower(coalesce(nullif(btrim(p.name),''),p.agent_key)),p.agent_key),'[]'::jsonb)
  into v_staff
  from public.profiles p
  where p.active is true and p.role='agent' and nullif(btrim(p.agent_key),'') is not null;
  return jsonb_build_object('status','ready','month',null,'publicationEnabled',false,'staff',v_staff);
end
$$;
revoke all on function public.read_sve_management_meter() from public,anon,authenticated,service_role;
grant execute on function public.read_sve_management_meter() to authenticated;
commit;
