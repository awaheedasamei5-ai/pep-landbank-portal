-- Use the allocator's exact slot and still-current booking confirmation
-- IDs for automatic reports. A manual duty still requires the conservative
-- single-outing check because it does not have a durable session identity.
create or replace function public.site_visit_assigned_report_cohort(p_duty_id uuid)
returns table(facts jsonb,booking_ids uuid[])
language sql stable security definer set search_path='' as $$
  with duty as (
    select d.id,d.duty_date,d.site,d.assignment_source from public.site_visit_manager_duties d
    where d.id=p_duty_id and d.status in ('submitted','completed')
      and d.duty_date <= (now() at time zone 'Africa/Accra')::date
  ), matched as (
    select d.id as duty_id,d.duty_date,d.site as duty_site,
      v.id,v.attended,a.slot_time as normalized_time,to_char(a.slot_time,'HH24:MI') as display_time,
      true as same_site
    from duty d
    join public.site_visit_automatic_duty_slots a on a.duty_id=d.id and a.duty_date=d.duty_date
      and a.site_key=public.site_visit_roster_site(d.site) and a.released_at is null
    join public.site_visit_roster_booking_marks m on m.duty_date=a.duty_date
      and m.site_key=a.site_key and m.slot_time=a.slot_time and m.invalidated_at is null
    join public.site_visits v on v.id=m.visit_id and v.visit_date=m.duty_date
      and public.site_visit_roster_site(v.site)=m.site_key and public.site_visit_roster_time(v.visit_time)=m.slot_time
      and public.site_visit_roster_booking_open(v.deleted_at,v.status)
    where d.assignment_source='automatic'
    union all
    select d.id,d.duty_date,d.site,v.id,v.attended,public.site_visit_roster_time(v.visit_time),btrim(v.visit_time),
      public.site_visit_roster_site(v.site) is not distinct from public.site_visit_roster_site(d.site)
    from duty d join public.site_visits v on v.visit_date=d.duty_date and v.deleted_at is null
    where d.assignment_source='manual' and public.site_visit_roster_site(d.site) is not null
      and not exists (select 1 from public.site_visit_manager_duties x
        where x.duty_date=d.duty_date and x.id<>d.id and x.status<>'cancelled')
  ), booked as (
    select v.*, answer.id is not null as feedback_received,
      case when answer.overall_rating between 1 and 5 then answer.overall_rating end as rating
    from matched v left join lateral (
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
    and count(*) filter(where not same_site)=0 and count(*) filter(where attended is true)>0;
$$;
revoke all on function public.site_visit_assigned_report_cohort(uuid) from public,anon,authenticated;
