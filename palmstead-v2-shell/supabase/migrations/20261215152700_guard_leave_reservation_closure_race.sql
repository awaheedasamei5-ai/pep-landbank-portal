begin;

-- Keep the deployed neighboring-workday rule. Extend the deployed closure
-- lock to cover initial reservations and replacement dates as well.
create or replace function public.guard_existing_annual_leave_closure()
returns trigger
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  check_calendar boolean := false;
begin
  if new.status not in ('planned', 'pending', 'approved', 'rescheduled')
     or new.is_emergency is true
     or pg_catalog.jsonb_typeof(new.dates) is distinct from 'array' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    check_calendar := true;
  elsif new.dates is distinct from old.dates then
    check_calendar := true;
  elsif old.status is distinct from new.status then
    check_calendar := new.status = 'approved'
       or (new.status = 'pending' and old.status in ('planned', 'rescheduled'));
  end if;

  if check_calendar then
    -- This trigger runs after the existing per-actor roster lock and before
    -- validate_leave_reservation takes the global leave-reservation lock.
    lock table public.leave_holidays in share mode;
    if exists (
      select 1 from public.leave_holidays h
      where new.dates ? pg_catalog.to_char(h.holiday_date, 'YYYY-MM-DD')
    ) then
      raise exception 'These leave dates now include a company closure or configured holiday. Choose new dates before approval.'
        using errcode = 'PLV01';
    end if;
  end if;
  return new;
end
$$;

revoke all on function public.guard_existing_annual_leave_closure() from public, anon, authenticated;

drop trigger if exists leave_existing_annual_closure_guard on public.leave_requests;
create trigger leave_existing_annual_closure_guard
before insert or update of status, dates on public.leave_requests
for each row execute function public.guard_existing_annual_leave_closure();

commit;
