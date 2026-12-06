-- Site Visit policy only. Do not change ordinary annual leave or holidays in
-- other modules. Use Management's maintained dates plus observed days from
-- Ghana's published 2026 annual circular (not the commemorative-day list):
-- https://mint.gov.gh/documents/statutory-holidays-commemorative-days-in-the-republic-of-ghana-for-the-year-2026
-- Movable / additional holidays without a confirmed date in that annual
-- circular, and later years, must be recorded in Management's calendar.
create function public.site_visit_is_observed_holiday(p_date date)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(p_date in (
    date '2026-01-01',date '2026-01-09',date '2026-03-06',
    date '2026-04-03',date '2026-04-06',date '2026-05-01',
    date '2026-07-03',date '2026-09-21',date '2026-12-04',
    date '2026-12-25',date '2026-12-28'),false)
    or exists(select 1 from public.leave_holidays h where h.holiday_date=p_date);
$$;
revoke all on function public.site_visit_is_observed_holiday(date) from public,anon,authenticated;

create function public.site_visit_extra_duty_date(p_date date)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(extract(isodow from p_date) in (6,7),false) or public.site_visit_is_observed_holiday(p_date);
$$;
revoke all on function public.site_visit_extra_duty_date(date) from public,anon,authenticated;

-- The existing unique index gives one credit per manager and calendar date,
-- including when a Saturday or Sunday is itself a holiday.
create or replace function public.site_visit_credit_weekend_duty()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status='completed' and (tg_op='INSERT' or old.status is distinct from 'completed')
    and new.reviewed_by is not null and new.reviewed_by<>new.manager_id
    and public.site_visit_extra_duty_date(new.duty_date) then
    insert into public.site_visit_comp_leave_units(duty_id,manager_id,duty_date)
      values(new.id,new.manager_id,new.duty_date)
      on conflict(manager_id,duty_date) do nothing;
  end if;
  return new;
end;
$$;

create or replace function public.site_visit_comp_report_is_current(p_version uuid,p_duty uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.site_visit_comp_report_versions v
    join public.site_visit_assigned_private_reports a on a.archive_id=v.private_archive_id and a.duty_id=v.duty_id
    join public.site_visit_manager_duties d on d.id=a.duty_id and d.manager_id=a.author_id
    join public.profiles p on p.id=d.manager_id and p.active
    join public.site_visit_duty_managers roster on roster.profile_id=p.id and roster.active
    join lateral public.site_visit_assigned_report_cohort(d.id) exact on exact.booking_ids=a.source_booking_ids
    where v.id=p_version and v.duty_id=p_duty and d.status='completed'
      and d.reviewed_by is not null and d.reviewed_by<>d.manager_id
      and a.archived_at is not null and cardinality(a.source_booking_ids)>0
      and public.site_visit_extra_duty_date(d.duty_date)
  ) or exists (
    select 1 from public.site_visit_comp_report_versions v
    join public.site_visit_comp_archive_candidates(p_duty) found on found.duty_id=v.duty_id and found.report_id=v.report_id
      and found.storage_object_id=v.storage_object_id and found.storage_version=v.storage_version
      and found.storage_updated_at=v.storage_updated_at and found.storage_path=v.storage_path
    where v.id=p_version and v.duty_id=p_duty
  );
$$;
revoke all on function public.site_visit_comp_report_is_current(uuid,uuid) from public,anon,authenticated;

create or replace function public.request_site_visit_comp_leave_with_reports(p_leave_date date,p_reason text,
  p_first_unit_id uuid,p_first_report_version_id uuid,p_second_unit_id uuid,p_second_report_version_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); request_key uuid; available_count integer; first_report uuid; second_report uuid;
begin
  if actor is null or not exists (select 1 from public.profiles p join public.site_visit_duty_managers m
    on m.profile_id=p.id and m.active where p.id=actor and p.active) then
    raise exception 'Active Site Visit manager access required.' using errcode='42501';
  end if;
  if p_leave_date is null or p_leave_date <= (now() at time zone 'Africa/Accra')::date
    or extract(isodow from p_leave_date) not between 1 and 5
    or length(btrim(coalesce(p_reason,''))) not between 5 and 1000 then
    raise exception 'Choose a future working day and give a reason.' using errcode='22023';
  end if;
  if p_first_unit_id is null or p_second_unit_id is null or p_first_unit_id=p_second_unit_id
    or p_first_report_version_id is null or p_second_report_version_id is null
    or p_first_report_version_id=p_second_report_version_id then
    raise exception 'Select two different verified duty reports.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
  if public.site_visit_is_observed_holiday(p_leave_date)
    or exists(select 1 from public.site_visit_manager_duties d where d.manager_id=actor
      and d.duty_date=p_leave_date and d.status in ('scheduled','submitted'))
    or exists(select 1 from public.leave_requests r join public.profiles p on p.agent_key=r.agent_key
      where p.id=actor and r.status in ('planned','pending','approved','rescheduled') and r.dates ? p_leave_date::text)
    or exists(select 1 from public.site_visit_comp_leave_requests r where r.manager_id=actor
      and r.leave_date=p_leave_date and r.status in ('pending','approved')) then
    raise exception 'This day is unavailable for Site Visit leave.' using errcode='23514';
  end if;
  perform 1 from public.site_visit_comp_leave_units u where u.id in (p_first_unit_id,p_second_unit_id)
    and u.manager_id=actor order by u.id for update;
  select count(*) into available_count from public.site_visit_comp_leave_units u
  join public.site_visit_manager_duties d on d.id=u.duty_id and d.manager_id=u.manager_id and d.duty_date=u.duty_date
  where u.id in (p_first_unit_id,p_second_unit_id) and u.manager_id=actor and u.used_at is null and u.request_id is null
    and public.site_visit_comp_report_is_current(case when u.id=p_first_unit_id then p_first_report_version_id
      else p_second_report_version_id end,d.id);
  if not exists(select 1 from public.site_visit_comp_leave_units u
    where u.id in (p_first_unit_id,p_second_unit_id) and u.manager_id=actor and u.request_id is null and u.used_at is null
      and extract(isodow from u.duty_date) in (6,7)) then
    raise exception 'At least one report must be from a Saturday or Sunday visit.' using errcode='23514';
  end if;
  select coalesce(v.report_id,v.private_archive_id) into first_report from public.site_visit_comp_report_versions v where v.id=p_first_report_version_id;
  select coalesce(v.report_id,v.private_archive_id) into second_report from public.site_visit_comp_report_versions v where v.id=p_second_report_version_id;
  if available_count<>2 or first_report is null or second_report is null or first_report=second_report then
    raise exception 'Two distinct verified weekend or holiday visits with completed reports are required.'
      using errcode='23514';
  end if;
  insert into public.site_visit_comp_leave_requests(manager_id,leave_date,reason,report_evidence_required)
    values(actor,p_leave_date,btrim(p_reason),true) returning id into request_key;
  update public.site_visit_comp_leave_units set request_id=request_key
    where id in (p_first_unit_id,p_second_unit_id) and manager_id=actor and request_id is null and used_at is null;
  get diagnostics available_count=row_count;
  if available_count<>2 then raise exception 'Duty balance changed. Please retry.' using errcode='40001'; end if;
  insert into public.site_visit_comp_request_evidence(request_id,unit_id,report_version_id)
    values(request_key,p_first_unit_id,p_first_report_version_id),(request_key,p_second_unit_id,p_second_report_version_id);
  insert into public.site_visit_comp_leave_events(request_id,actor_id,event_type,note)
    values(request_key,actor,'requested',btrim(p_reason));
  return request_key;
end;
$$;
revoke all on function public.request_site_visit_comp_leave_with_reports(date,text,uuid,uuid,uuid,uuid) from public,anon;
grant execute on function public.request_site_visit_comp_leave_with_reports(date,text,uuid,uuid,uuid,uuid) to authenticated;


create or replace function public.site_visit_guard_comp_report_approval()
returns trigger language plpgsql security definer set search_path='' as $$
declare check_count integer;
begin
  if new.report_evidence_required and new.status='approved' and old.status='pending' then
    if not public.site_visit_comp_is_management() or auth.uid()=new.manager_id then
      raise exception 'A different active manager must review the request.' using errcode='42501';
    end if;
    if public.site_visit_is_observed_holiday(new.leave_date) then
      raise exception 'Choose a normal working day for Site Visit leave.' using errcode='23514';
    end if;
    if not exists(select 1 from public.site_visit_comp_request_evidence e
      join public.site_visit_comp_leave_units u on u.id=e.unit_id and u.request_id=new.id and u.manager_id=new.manager_id
      where e.request_id=new.id and extract(isodow from u.duty_date) in (6,7)) then
      raise exception 'At least one report must be from a Saturday or Sunday visit.' using errcode='23514';
    end if;
    select count(*) into check_count from public.site_visit_comp_request_evidence e
      join public.site_visit_comp_leave_units u on u.id=e.unit_id and u.request_id=new.id and u.manager_id=new.manager_id
      where e.request_id=new.id and u.used_at is not null
        and public.site_visit_comp_report_is_current(e.report_version_id,u.duty_id);
    if check_count<>2 then raise exception 'The original duty reports changed or are unavailable. Decline and request fresh evidence.'
      using errcode='23514'; end if;
  end if;
  return new;
end;
$$;
revoke all on function public.site_visit_guard_comp_report_approval() from public,anon,authenticated;
-- If a holiday was confirmed after the outing was verified, creating its
-- exact report can still award the single eligible credit.
create or replace function public.site_visit_enroll_private_archive_evidence()
returns trigger language plpgsql security definer set search_path='' as $$
declare evidence_id uuid;
begin
  if old.archive_id is not null and new is distinct from old then
    raise exception 'An archived report cannot be changed.' using errcode='23514';
  end if;
  if new.archive_id is not null and old.archive_id is null then
    insert into public.site_visit_comp_report_versions(duty_id,private_archive_id,attested_by,attested_at)
      values(new.duty_id,new.archive_id,null,new.archived_at) returning id into evidence_id;
    insert into public.site_visit_comp_leave_units(duty_id,manager_id,duty_date)
      select d.id,d.manager_id,d.duty_date from public.site_visit_manager_duties d
      where d.id=new.duty_id and public.site_visit_extra_duty_date(d.duty_date)
        and public.site_visit_comp_report_is_current(evidence_id,d.id)
      on conflict(manager_id,duty_date) do nothing;
  end if;
  return new;
end;
$$;

-- Add missed historical holiday credits only where the exact, verified archive
-- already exists. Do not create requests, recalculate already-spent credits, or
-- count previously unverified visits.
insert into public.site_visit_comp_leave_units(duty_id,manager_id,duty_date)
select distinct on (d.manager_id,d.duty_date) d.id,d.manager_id,d.duty_date
from public.site_visit_manager_duties d
join public.site_visit_comp_report_versions v on v.duty_id=d.id and v.private_archive_id is not null
where extract(isodow from d.duty_date) between 1 and 5
  and public.site_visit_is_observed_holiday(d.duty_date)
  and public.site_visit_comp_report_is_current(v.id,d.id)
order by d.manager_id,d.duty_date,d.id
on conflict(manager_id,duty_date) do nothing;
