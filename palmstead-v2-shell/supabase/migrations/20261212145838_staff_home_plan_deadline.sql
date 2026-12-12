begin;
-- Only the current company deadline is disclosed; this does not submit a plan,
-- decide whether today is an employee's workday, or award anything.
create function public.read_staff_plan_deadline()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog set row_security=off as $$
declare
 v_actor uuid:=auth.uid();
 v_day date:=(statement_timestamp() at time zone 'Africa/Accra')::date;
 v_cutoff time;
begin
 if v_actor is null or not exists(select 1 from public.profiles p
   where p.id=v_actor and p.role='agent' and p.active is true)
   or public.has_permission('operations.todos.view') is distinct from true then
    raise exception 'Active Staff with Operations access required' using errcode='42501';
 end if;
 select d.cutoff into v_cutoff from workday_private.deadline_for(v_day) d;
 if v_cutoff is null then return null; end if;
 return jsonb_build_object('day',v_day,'cutoff',to_char(v_cutoff,'HH24:MI'));
end
$$;
revoke all on function public.read_staff_plan_deadline() from public,anon,authenticated,service_role;
grant execute on function public.read_staff_plan_deadline() to authenticated;
commit;
