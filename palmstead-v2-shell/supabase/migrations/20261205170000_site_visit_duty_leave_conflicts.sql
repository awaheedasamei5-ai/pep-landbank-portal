-- A manager cannot be assigned a visit day already reserved as leave, and
-- cannot reserve leave over an outstanding visit duty. Both checks run in the
-- database so alternate clients cannot bypass the calendar UI.
create or replace function public.site_visit_guard_duty_leave()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_key text;
begin
  if new.status in ('scheduled','submitted') then
    select p.agent_key into v_key from public.profiles p where p.id=new.manager_id;
    if exists (
      select 1 from public.leave_requests r
      cross join lateral jsonb_array_elements_text(r.dates) d(value)
      where r.agent_key=v_key and r.status in ('planned','pending','approved','rescheduled')
        and d.value=new.duty_date::text
    ) then
      raise exception 'This manager has leave reserved on the visit date.' using errcode='23514';
    end if;
  end if;
  if new.status='completed' and new.reviewed_by=new.manager_id then
    raise exception 'A Site Visit manager cannot verify their own duty.' using errcode='42501';
  end if;
  return new;
end;
$$;
revoke all on function public.site_visit_guard_duty_leave() from public,anon,authenticated;
create trigger site_visit_guard_duty_leave before insert or update on public.site_visit_manager_duties
  for each row execute function public.site_visit_guard_duty_leave();

create or replace function public.site_visit_guard_leave_duty()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_manager_id uuid;
begin
  if new.status in ('planned','pending','approved','rescheduled') then
    select p.id into v_manager_id from public.profiles p where p.agent_key=new.agent_key;
    if v_manager_id is not null and exists (
      select 1 from public.site_visit_manager_duties d
      where d.manager_id=v_manager_id and d.status in ('scheduled','submitted')
        and new.dates ? d.duty_date::text
    ) then
      raise exception 'A selected leave date conflicts with a Site Visit duty. Ask Management to reassign the visit first.' using errcode='23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.site_visit_guard_leave_duty() from public,anon,authenticated;
create trigger site_visit_guard_leave_duty before insert or update on public.leave_requests
  for each row execute function public.site_visit_guard_leave_duty();

