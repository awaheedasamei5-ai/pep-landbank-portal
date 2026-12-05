-- Attach the opt-in private assigned report archive directly. No public token or
-- client-supplied PDF is evidence, and downloading a PDF never grants credit.
alter table public.site_visit_comp_report_versions
  add column private_archive_id uuid unique references public.site_visit_assigned_private_reports(archive_id),
  alter column report_id drop not null,
  alter column attested_by drop not null,
  alter column storage_object_id drop not null,
  alter column storage_version drop not null,
  alter column storage_updated_at drop not null,
  alter column storage_path drop not null;
alter table public.site_visit_comp_report_versions add constraint site_visit_report_evidence_one_source check (
  (private_archive_id is not null and report_id is null and storage_object_id is null
    and storage_version is null and storage_updated_at is null and storage_path is null and attested_by is null)
  or (private_archive_id is null and report_id is not null and storage_object_id is not null
    and storage_version is not null and storage_updated_at is not null and storage_path is not null and attested_by is not null)
);

create function public.site_visit_enroll_private_archive_evidence()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.archive_id is not null and new is distinct from old then
    raise exception 'An archived report cannot be changed.' using errcode='23514';
  end if;
  if new.archive_id is not null and old.archive_id is null then
    insert into public.site_visit_comp_report_versions(duty_id,private_archive_id,attested_by,attested_at)
      values(new.duty_id,new.archive_id,null,new.archived_at);
  end if;
  return new;
end;
$$;
revoke all on function public.site_visit_enroll_private_archive_evidence() from public,anon,authenticated;
create trigger site_visit_publish_private_archive_evidence after update on public.site_visit_assigned_private_reports
  for each row execute function public.site_visit_enroll_private_archive_evidence();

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
      and extract(isodow from d.duty_date) in (6,7)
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
  if exists(select 1 from public.leave_holidays h where h.holiday_date=p_leave_date)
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
  select coalesce(v.report_id,v.private_archive_id) into first_report from public.site_visit_comp_report_versions v where v.id=p_first_report_version_id;
  select coalesce(v.report_id,v.private_archive_id) into second_report from public.site_visit_comp_report_versions v where v.id=p_second_report_version_id;
  if available_count<>2 or first_report is null or second_report is null or first_report=second_report then
    raise exception 'Two distinct published reports matching your available weekend duties are required.'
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


drop function public.get_site_visit_comp_request_reports(uuid);
create function public.get_site_visit_comp_request_reports(p_request_id uuid)
returns table(duty_date date,site text,storage_path text,private_duty_id uuid,private_archive_id uuid)
language plpgsql stable security definer set search_path='' as $$
declare request_row public.site_visit_comp_leave_requests%rowtype; returned_count integer;
begin
  select r.* into request_row from public.site_visit_comp_leave_requests r where r.id=p_request_id
    and (public.site_visit_comp_is_management() or exists (
      select 1 from public.profiles p where p.id=r.manager_id and p.id=auth.uid() and p.active
    ));
  if not found then raise exception 'Request not available.' using errcode='42501'; end if;
  if not request_row.report_evidence_required then return; end if;
  return query select d.duty_date,d.site,v.storage_path,a.duty_id,a.archive_id
    from public.site_visit_comp_request_evidence e
    join public.site_visit_comp_report_versions v on v.id=e.report_version_id
    join public.site_visit_comp_leave_units u on u.id=e.unit_id and u.duty_id=v.duty_id and u.manager_id=request_row.manager_id
    join public.site_visit_manager_duties d on d.id=u.duty_id and d.manager_id=request_row.manager_id
    left join public.site_visit_assigned_private_reports a on a.archive_id=v.private_archive_id
      and a.duty_id=d.id and a.author_id=d.manager_id and a.archived_at is not null
    left join storage.objects o on o.id=v.storage_object_id and o.bucket_id='sve-reports' and o.name=v.storage_path
      and o.version=v.storage_version and o.updated_at=v.storage_updated_at
    left join storage.buckets b on b.id=o.bucket_id and b.public=false
    where e.request_id=p_request_id and (a.archive_id is not null or b.id is not null)
    order by d.duty_date,d.id;
  get diagnostics returned_count=row_count;
  if returned_count<>2 then raise exception 'The two original report attachments could not be verified.'
    using errcode='23514'; end if;
end;
$$;
revoke all on function public.get_site_visit_comp_request_reports(uuid) from public,anon;
grant execute on function public.get_site_visit_comp_request_reports(uuid) to authenticated;
