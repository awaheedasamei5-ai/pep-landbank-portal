-- Source candidate only. Existing report publishing is day-scoped, not
-- outing-scoped. Only an independently attested, unambiguous existing
-- archive is eligible here. Existing leave credits and requests stay intact.
alter table public.site_visit_comp_leave_requests
  add column report_evidence_required boolean not null default false;

create table public.site_visit_comp_report_versions (
  id uuid primary key default gen_random_uuid(),
  duty_id uuid not null references public.site_visit_manager_duties(id),
  report_id uuid not null references public.sve_day_reports(id),
  storage_object_id uuid not null,
  storage_version text not null check (btrim(storage_version) <> ''),
  storage_updated_at timestamptz not null,
  storage_path text not null,
  attested_by uuid not null references public.profiles(id),
  attested_at timestamptz not null default now(),
  unique (duty_id, storage_object_id, storage_version)
);

create table public.site_visit_comp_request_evidence (
  request_id uuid not null references public.site_visit_comp_leave_requests(id),
  unit_id uuid not null references public.site_visit_comp_leave_units(id),
  report_version_id uuid not null references public.site_visit_comp_report_versions(id),
  primary key(request_id,unit_id),
  unique(request_id,report_version_id)
);

alter table public.site_visit_comp_report_versions enable row level security;
alter table public.site_visit_comp_request_evidence enable row level security;
revoke all on public.site_visit_comp_report_versions,public.site_visit_comp_request_evidence
  from public,anon,authenticated;

-- Never return these internal Storage records to a client. The stored day
-- artifact cannot distinguish an outing if it mixes sites, or if different
-- duties share its date. Match exact booked UUIDs (not names, text, or date
-- alone); legacy day reports lacking that evidence do not qualify.
create function public.site_visit_comp_archive_candidates(p_duty_id uuid default null)
returns table(duty_id uuid,report_id uuid,manager_id uuid,duty_date date,site text,storage_object_id uuid,
  storage_version text,storage_updated_at timestamptz,storage_path text)
language sql stable security definer set search_path='' as $$
  select d.id,r.id,d.manager_id,d.duty_date,d.site,o.id,o.version,o.updated_at,o.name
  from public.site_visit_manager_duties d
  join public.profiles p on p.id=d.manager_id and p.active
  join public.site_visit_duty_managers roster on roster.profile_id=p.id and roster.active
  join public.sve_day_reports r on r.visit_date=d.duty_date
    and lower(btrim(r.site))=lower(btrim(d.site))
    and r.prepared_by=p.agent_key and r.status='sent' and r.sent_at is not null
  join storage.objects o on o.bucket_id='sve-reports' and o.name=r.report_pdf_path
    and nullif(btrim(o.version),'') is not null and o.updated_at is not null
    and o.name like ('day-reports/' || r.id::text || '/%.pdf')
  join storage.buckets b on b.id=o.bucket_id and b.public=false
  where d.status='completed' and d.reviewed_by is not null and d.reviewed_by<>d.manager_id
    and extract(isodow from d.duty_date) in (6,7)
    and (p_duty_id is null or d.id=p_duty_id)
    and exists (select 1 from public.sve_report_links l where l.day_report_id=r.id
      and l.storage_path=o.name and l.created_by=p.agent_key)
    and not exists (select 1 from public.site_visit_manager_duties x where x.duty_date=d.duty_date
      and x.id<>d.id and x.status<>'cancelled')
    and not exists (select 1 from public.site_visits s where s.visit_date=d.duty_date
      and s.deleted_at is null and (
        lower(btrim(s.site)) is distinct from lower(btrim(d.site)) or nullif(btrim(s.visit_time),'') is null))
    and 1 = (select count(distinct lower(btrim(s.visit_time))) from public.site_visits s
      where s.visit_date=d.duty_date and s.deleted_at is null)
    and exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(r.entries)='array' then r.entries else '[]'::jsonb end) entry
      join public.site_visits s on s.id::text=entry.value->>'siteVisitId'
      where s.visit_date=d.duty_date and s.deleted_at is null and s.attended is true
        and lower(btrim(s.site))=lower(btrim(d.site))
    );
$$;
revoke all on function public.site_visit_comp_archive_candidates(uuid) from public,anon,authenticated;

create function public.list_site_visit_comp_attestation_candidates()
returns table(duty_id uuid,report_id uuid,duty_date date,site text)
language sql stable security definer set search_path='' as $$
  select found.duty_id,found.report_id,found.duty_date,found.site
  from public.site_visit_comp_archive_candidates() found
  where public.site_visit_comp_is_management()
    and found.manager_id<>auth.uid()
    and exists (select 1 from public.site_visit_comp_leave_units u where u.duty_id=found.duty_id
      and u.manager_id=found.manager_id and u.duty_date=found.duty_date and u.request_id is null and u.used_at is null)
    and not exists (select 1 from public.site_visit_comp_report_versions version
      where version.duty_id=found.duty_id and version.storage_object_id=found.storage_object_id
        and version.storage_version=found.storage_version and version.storage_updated_at=found.storage_updated_at)
  order by found.duty_date desc,found.duty_id;
$$;
revoke all on function public.list_site_visit_comp_attestation_candidates() from public,anon;
grant execute on function public.list_site_visit_comp_attestation_candidates() to authenticated;

create function public.site_visit_attest_comp_report(p_duty_id uuid,p_report_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare chosen record; result_id uuid;
begin
  if not public.site_visit_comp_is_management() then
    raise exception 'Management access required.' using errcode='42501';
  end if;
  perform 1 from public.site_visit_manager_duties d where d.id=p_duty_id for update;
  select found.* into chosen from public.site_visit_comp_archive_candidates(p_duty_id) found
  where found.report_id=p_report_id and found.manager_id<>auth.uid()
    and exists (select 1 from public.site_visit_comp_leave_units u where u.duty_id=found.duty_id
      and u.manager_id=found.manager_id and u.duty_date=found.duty_date and u.used_at is null and u.request_id is null);
  if not found then
    raise exception 'No private published report can be verified for this exact duty.' using errcode='23514';
  end if;
  insert into public.site_visit_comp_report_versions(duty_id,report_id,storage_object_id,storage_version,
    storage_updated_at,storage_path,attested_by)
  values(chosen.duty_id,chosen.report_id,chosen.storage_object_id,chosen.storage_version,
    chosen.storage_updated_at,chosen.storage_path,auth.uid())
  on conflict(duty_id,storage_object_id,storage_version) do nothing returning id into result_id;
  if result_id is null then
    select v.id into result_id from public.site_visit_comp_report_versions v where v.duty_id=chosen.duty_id
      and v.storage_object_id=chosen.storage_object_id and v.storage_version=chosen.storage_version
      and v.storage_updated_at=chosen.storage_updated_at;
    if result_id is null then raise exception 'Archived report metadata changed. Review and republish the report.'
      using errcode='23514'; end if;
  end if;
  return result_id;
end;
$$;
revoke all on function public.site_visit_attest_comp_report(uuid,uuid) from public,anon;
grant execute on function public.site_visit_attest_comp_report(uuid,uuid) to authenticated;

create function public.site_visit_comp_report_is_current(p_version uuid,p_duty uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.site_visit_comp_report_versions v
    join public.site_visit_comp_archive_candidates(p_duty) found on found.duty_id=v.duty_id and found.report_id=v.report_id
      and found.storage_object_id=v.storage_object_id and found.storage_version=v.storage_version
      and found.storage_updated_at=v.storage_updated_at and found.storage_path=v.storage_path
    where v.id=p_version and v.duty_id=p_duty
  );
$$;
revoke all on function public.site_visit_comp_report_is_current(uuid,uuid) from public,anon,authenticated;

create function public.list_site_visit_comp_report_options()
returns table(unit_id uuid,report_version_id uuid,duty_date date,site text)
language sql stable security definer set search_path='' as $$
  select u.id,v.id,u.duty_date,d.site
  from public.site_visit_comp_leave_units u
  join public.site_visit_manager_duties d on d.id=u.duty_id and d.manager_id=u.manager_id and d.duty_date=u.duty_date
  join public.site_visit_comp_report_versions v on v.duty_id=d.id
  where u.manager_id=auth.uid() and u.request_id is null and u.used_at is null
    and public.site_visit_comp_report_is_current(v.id,d.id)
  order by u.duty_date,u.id,v.id;
$$;
revoke all on function public.list_site_visit_comp_report_options() from public,anon;
grant execute on function public.list_site_visit_comp_report_options() to authenticated;

create function public.request_site_visit_comp_leave_with_reports(p_leave_date date,p_reason text,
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
  select v.report_id into first_report from public.site_visit_comp_report_versions v where v.id=p_first_report_version_id;
  select v.report_id into second_report from public.site_visit_comp_report_versions v where v.id=p_second_report_version_id;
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

create function public.get_site_visit_comp_request_reports(p_request_id uuid)
returns table(duty_date date,site text,storage_path text)
language plpgsql stable security definer set search_path='' as $$
declare request_row public.site_visit_comp_leave_requests%rowtype; returned_count integer;
begin
  select r.* into request_row from public.site_visit_comp_leave_requests r where r.id=p_request_id
    and (public.site_visit_comp_is_management() or exists (
      select 1 from public.profiles p where p.id=r.manager_id and p.id=auth.uid() and p.active
    ));
  if not found then raise exception 'Request not available.' using errcode='42501'; end if;
  if not request_row.report_evidence_required then return; end if;
  return query select d.duty_date,d.site,v.storage_path
    from public.site_visit_comp_request_evidence e
    join public.site_visit_comp_report_versions v on v.id=e.report_version_id
    join public.site_visit_comp_leave_units u on u.id=e.unit_id and u.duty_id=v.duty_id and u.manager_id=request_row.manager_id
    join public.site_visit_manager_duties d on d.id=u.duty_id and d.manager_id=request_row.manager_id
    join storage.objects o on o.id=v.storage_object_id and o.bucket_id='sve-reports' and o.name=v.storage_path
      and o.version=v.storage_version and o.updated_at=v.storage_updated_at
    join storage.buckets b on b.id=o.bucket_id and b.public=false
    where e.request_id=p_request_id order by d.duty_date,d.id;
  get diagnostics returned_count=row_count;
  if returned_count<>2 then raise exception 'The two original report attachments could not be verified.'
    using errcode='23514'; end if;
end;
$$;
revoke all on function public.get_site_visit_comp_request_reports(uuid) from public,anon;
grant execute on function public.get_site_visit_comp_request_reports(uuid) to authenticated;

-- Check against the shared decision core. Rollback also undoes any earlier
-- credit consumption if evidence fails. Existing non-evidence requests are
-- grandfathered, not rewritten or silently loaded into the new workflow.
create function public.site_visit_guard_comp_report_approval()
returns trigger language plpgsql security definer set search_path='' as $$
declare check_count integer;
begin
  if new.report_evidence_required and new.status='approved' and old.status='pending' then
    if not public.site_visit_comp_is_management() or auth.uid()=new.manager_id then
      raise exception 'A different active manager must review the request.' using errcode='42501';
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
create trigger site_visit_comp_report_approval_guard before update of status on public.site_visit_comp_leave_requests
for each row execute function public.site_visit_guard_comp_report_approval();

alter function public.site_visit_decide_comp_leave(uuid,boolean,text)
  rename to site_visit_decide_comp_leave_core;
revoke all on function public.site_visit_decide_comp_leave_core(uuid,boolean,text) from public,anon,authenticated;

create function public.site_visit_decide_comp_leave(p_request_id uuid,p_approve boolean,p_note text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.site_visit_comp_is_management() or not exists (
    select 1 from public.site_visit_comp_leave_requests r
      where r.id=p_request_id and not r.report_evidence_required
  ) then raise exception 'This is not an available legacy request.' using errcode='42501'; end if;
  perform public.site_visit_decide_comp_leave_core(p_request_id,p_approve,p_note);
end;
$$;
revoke all on function public.site_visit_decide_comp_leave(uuid,boolean,text) from public,anon;
grant execute on function public.site_visit_decide_comp_leave(uuid,boolean,text) to authenticated;

create function public.site_visit_decide_report_backed_comp_leave(p_request_id uuid,p_approve boolean,p_note text)
returns void language plpgsql security definer set search_path='' as $$
declare requester uuid;
begin
  if not public.site_visit_comp_is_management() then
    raise exception 'Management access required.' using errcode='42501';
  end if;
  select r.manager_id into requester from public.site_visit_comp_leave_requests r where r.id=p_request_id and r.report_evidence_required;
  if requester is null or requester=auth.uid() then raise exception 'A different manager must review this request.'
    using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(requester::text,0));
  perform public.site_visit_decide_comp_leave_core(p_request_id,p_approve,p_note);
end;
$$;
revoke all on function public.site_visit_decide_report_backed_comp_leave(uuid,boolean,text) from public,anon;
grant execute on function public.site_visit_decide_report_backed_comp_leave(uuid,boolean,text) to authenticated;

-- Apply only with the coordinated evidence-backed UI. No new request can
-- reserve qualifying duties without supplying the two secured reports.
revoke all on function public.site_visit_request_comp_leave(date,text) from public,anon,authenticated;
