-- An assigned manager can close out their exact outing without being given
-- company-wide Site Visit Experience report permissions. Archive facts and
-- source booking UUIDs are private, not share links or a leave approval.
create table public.site_visit_assigned_private_reports (
  duty_id uuid primary key references public.site_visit_manager_duties(id),
  author_id uuid not null references public.profiles(id),
  revision integer not null default 1 check (revision > 0),
  summary text not null check (length(summary) between 20 and 3000),
  updated_at timestamptz not null default now(),
  archive_id uuid unique,
  archived_at timestamptz,
  archive_facts jsonb,
  source_booking_ids uuid[],
  check (
    (archive_id is null and archived_at is null and archive_facts is null and source_booking_ids is null)
    or
    (archive_id is not null and archived_at is not null and archive_facts is not null and cardinality(source_booking_ids) > 0)
  )
);
alter table public.site_visit_assigned_private_reports enable row level security;
revoke all on public.site_visit_assigned_private_reports from public,anon,authenticated;

-- Legacy duty rows have a date/site, not a booking or session key. Until a
-- dedicated booking linkage is available, require exactly one distinguishable
-- live duty/site/time across that date, resolve real active booking IDs in a
-- single snapshot, and decline all mixed-date/cohort cases. No caller-supplied
-- IDs, phones, names, comments, invitations, URLs or client rows leave here.
create function public.site_visit_assigned_report_cohort(p_duty_id uuid)
returns table(facts jsonb,booking_ids uuid[])
language sql stable security definer set search_path='' as $$
  with duty as (
    select d.id,d.duty_date,d.site from public.site_visit_manager_duties d
    where d.id=p_duty_id and d.status in ('submitted','completed')
      and d.duty_date <= (now() at time zone 'Africa/Accra')::date
      and not exists (select 1 from public.site_visit_manager_duties x
        where x.duty_date=d.duty_date and x.id<>d.id and x.status<>'cancelled')
  ), booked as (
    select d.id as duty_id,d.duty_date,d.site as duty_site,
      v.id, v.site, nullif(lower(btrim(v.visit_time)),'') as normalized_time,
      btrim(v.visit_time) as display_time,v.attended,
      answer.id is not null as feedback_received,
      case when answer.overall_rating between 1 and 5 then answer.overall_rating end as rating
    from duty d
    join public.site_visits v on v.visit_date=d.duty_date and v.deleted_at is null
    left join lateral (
      select s.id,s.overall_rating
      from public.site_visit_experience_invites i
      join public.site_visit_experience_submissions s on s.invite_id=i.id
      where i.site_visit_id=v.id and v.attended is true
      order by s.created_at desc nulls last,s.id desc
      limit 1
    ) answer on true
  )
  select jsonb_build_object(
    'dutyId',duty_id,'date',duty_date,'site',duty_site,'visitTime',min(display_time),
    'booked',count(*),'attended',count(*) filter(where attended is true),
    'didNotAttend',count(*) filter(where attended is false),
    'unconfirmed',count(*) filter(where attended is null),
    'feedbackReceived',count(*) filter(where feedback_received),
    'feedbackMissing',count(*) filter(where attended is true and not feedback_received),
    'rated',count(rating),'averageRating',round(avg(rating)::numeric,2)
  ),array_agg(id order by id)
  from booked
  group by duty_id,duty_date,duty_site
  having count(distinct normalized_time)=1 and count(*) filter(where normalized_time is null)=0
    and count(*) filter(where lower(btrim(site)) is distinct from lower(btrim(duty_site)))=0
    and count(*) filter(where attended is true)>0;
$$;
revoke all on function public.site_visit_assigned_report_cohort(uuid) from public,anon,authenticated;

create function public.site_visit_get_assigned_report(p_duty_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); role_name text; assigned boolean; duty_row public.site_visit_manager_duties%rowtype;
  report public.site_visit_assigned_private_reports%rowtype; found_facts jsonb;
begin
  select p.role into role_name from public.profiles p where p.id=actor and p.active;
  if role_name is null then raise exception 'Report not available.' using errcode='42501'; end if;
  select * into duty_row from public.site_visit_manager_duties d where d.id=p_duty_id;
  assigned:=duty_row.manager_id=actor and exists(select 1 from public.site_visit_duty_managers m where m.profile_id=actor and m.active);
  if not coalesce(assigned,false) and role_name<>'manager' then
    raise exception 'Report not available.' using errcode='42501';
  end if;
  select * into report from public.site_visit_assigned_private_reports r where r.duty_id=p_duty_id;
  if report.archive_id is not null and (role_name='manager' or (assigned and report.author_id=actor)) then
    return jsonb_build_object(
      'state','archived','revision',report.revision,'summary',report.summary,'facts',report.archive_facts,
      'archiveId',report.archive_id,'archivedAt',report.archived_at
    );
  end if;
  if not coalesce(assigned,false) or (report.author_id is not null and report.author_id<>actor) then
    raise exception 'Report not available.' using errcode='42501';
  end if;
  select c.facts into found_facts from public.site_visit_assigned_report_cohort(p_duty_id) c;
  if found_facts is null then
    raise exception 'This duty does not yet have one confirmed outing with an attended booking.' using errcode='23514';
  end if;
  return jsonb_build_object('state','draft','revision',coalesce(report.revision,0),'summary',coalesce(report.summary,''),
    'facts',found_facts,'archiveId',null,'archivedAt',null);
end;
$$;
revoke all on function public.site_visit_get_assigned_report(uuid) from public,anon;
grant execute on function public.site_visit_get_assigned_report(uuid) to authenticated;

create function public.site_visit_list_assigned_reports()
returns table(duty_id uuid,duty_date date,site text,state text)
language sql stable security definer set search_path='' as $$
  select d.id,d.duty_date,d.site,case when r.archive_id is null then 'draft' else 'archived' end
  from public.profiles actor
  join public.site_visit_manager_duties d on
    (d.manager_id=actor.id and d.status in ('submitted','completed'))
    or (actor.role='manager' and exists (
      select 1 from public.site_visit_assigned_private_reports a where a.duty_id=d.id and a.archive_id is not null
    ))
  left join public.site_visit_assigned_private_reports r on r.duty_id=d.id
  where actor.id=auth.uid() and actor.active
    and d.duty_date <= (now() at time zone 'Africa/Accra')::date
    and (
      (d.manager_id=actor.id and (r.author_id is null or r.author_id=actor.id)
        and exists (select 1 from public.site_visit_duty_managers m where m.profile_id=actor.id and m.active))
      or (actor.role='manager' and r.archive_id is not null)
    )
  order by d.duty_date desc,d.id;
$$;
revoke all on function public.site_visit_list_assigned_reports() from public,anon;
grant execute on function public.site_visit_list_assigned_reports() to authenticated;

create function public.site_visit_save_assigned_report(p_duty_id uuid,p_revision integer,p_summary text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); prior public.site_visit_assigned_private_reports%rowtype; result_facts jsonb;
begin
  perform 1 from public.site_visit_manager_duties d join public.profiles p on p.id=d.manager_id and p.active
    join public.site_visit_duty_managers m on m.profile_id=p.id and m.active
    where d.id=p_duty_id and d.manager_id=actor and d.status in ('submitted','completed') for update of d;
  if not found then raise exception 'Only the assigned site manager can edit this report.' using errcode='42501'; end if;
  if p_revision is null or p_revision<0 or length(btrim(coalesce(p_summary,''))) not between 20 and 3000 then
    raise exception 'Enter a meaningful 20 to 3000 character closeout summary.' using errcode='22023';
  end if;
  select c.facts into result_facts from public.site_visit_assigned_report_cohort(p_duty_id) c;
  if result_facts is null then
    raise exception 'One exact attended outing must be verified first.' using errcode='23514';
  end if;
  select * into prior from public.site_visit_assigned_private_reports r where r.duty_id=p_duty_id for update;
  if prior.archive_id is not null then raise exception 'The archived report cannot be changed.' using errcode='23514'; end if;
  if (prior.author_id is not null and prior.author_id<>actor) then
    raise exception 'Report not available.' using errcode='42501';
  end if;
  if coalesce(prior.revision,0)<>p_revision then
    raise exception 'Another window updated the draft. Reload before saving.' using errcode='40001';
  end if;
  insert into public.site_visit_assigned_private_reports as r(duty_id,author_id,summary)
    values(p_duty_id,actor,btrim(p_summary))
    on conflict(duty_id) do update set summary=excluded.summary,revision=r.revision+1,updated_at=now();
  return public.site_visit_get_assigned_report(p_duty_id);
end;
$$;
revoke all on function public.site_visit_save_assigned_report(uuid,integer,text) from public,anon;
grant execute on function public.site_visit_save_assigned_report(uuid,integer,text) to authenticated;

create function public.site_visit_archive_assigned_report(p_duty_id uuid,p_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); prior public.site_visit_assigned_private_reports%rowtype;
  result_facts jsonb; exact_bookings uuid[];
begin
  perform 1 from public.site_visit_manager_duties d join public.profiles p on p.id=d.manager_id and p.active
    join public.site_visit_duty_managers m on m.profile_id=p.id and m.active
    where d.id=p_duty_id and d.manager_id=actor and d.status in ('submitted','completed') for update of d;
  if not found then raise exception 'Only the assigned site manager can archive this report.' using errcode='42501'; end if;
  select * into prior from public.site_visit_assigned_private_reports r where r.duty_id=p_duty_id for update;
  if not found or prior.author_id<>actor then
    raise exception 'Save your closeout draft before archiving.' using errcode='23514';
  end if;
  if prior.archive_id is not null then return public.site_visit_get_assigned_report(p_duty_id); end if;
  if p_revision is distinct from prior.revision then
    raise exception 'Another window updated the draft. Reload before archiving.' using errcode='40001';
  end if;
  select c.facts,c.booking_ids into result_facts,exact_bookings from public.site_visit_assigned_report_cohort(p_duty_id) c;
  if result_facts is null or (result_facts->>'unconfirmed')::integer<>0 then
    raise exception 'Record attendance for every booking in the exact outing before archiving.' using errcode='23514';
  end if;
  update public.site_visit_assigned_private_reports r set
    archive_id=gen_random_uuid(),archived_at=now(),archive_facts=result_facts,
    source_booking_ids=exact_bookings,revision=prior.revision+1,updated_at=now()
    where r.duty_id=p_duty_id and r.archive_id is null;
  return public.site_visit_get_assigned_report(p_duty_id);
end;
$$;
revoke all on function public.site_visit_archive_assigned_report(uuid,integer) from public,anon;
grant execute on function public.site_visit_archive_assigned_report(uuid,integer) to authenticated;
