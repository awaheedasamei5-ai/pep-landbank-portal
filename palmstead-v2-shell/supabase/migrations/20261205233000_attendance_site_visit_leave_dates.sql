-- Attendance sees only approved day/employee identifiers, not the request,
-- report evidence, reason or approval notes. The grant is not an approval
-- or a clock-in and does not alter Annual Leave.
create index site_visit_comp_approved_attendance_dates
  on public.site_visit_comp_leave_requests (leave_date, manager_id)
  where status = 'approved';

create function public.attendance_site_visit_leave_dates(
  p_from date,
  p_to date,
  p_staff_key text default null
)
returns table (staff_id uuid, staff_key text, staff_name text, leave_date date)
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_is_manager boolean;
begin
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to)
     or p_from > p_to or p_to - p_from > 365 then
    raise exception 'Choose a valid attendance date range.' using errcode = '22023';
  end if;

  select p.role = 'manager' into actor_is_manager
  from public.profiles p where p.id = actor and p.active;
  if not found then
    raise exception 'Active staff access is required.' using errcode = '42501';
  end if;

  return query
    select p.id, p.agent_key, p.name, r.leave_date
    from public.site_visit_comp_leave_requests r
    join public.profiles p on p.id = r.manager_id
    where r.status = 'approved'
      and r.leave_date between p_from and p_to
      and (r.manager_id = actor or actor_is_manager)
      and (p_staff_key is null or p.agent_key = p_staff_key)
    order by r.leave_date desc, p.id;
end;
$$;
revoke all on function public.attendance_site_visit_leave_dates(date,date,text) from public,anon;
grant execute on function public.attendance_site_visit_leave_dates(date,date,text) to authenticated;
