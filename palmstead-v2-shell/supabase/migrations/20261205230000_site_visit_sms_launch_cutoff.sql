-- Dispatch remains opt-in. Leave historical rows untouched and unavailable to launch workers.
create function public.site_visit_claim_duty_notices_since(p_not_before timestamptz, p_limit integer default 4)
returns table(duty_id uuid,recipient_id uuid,notice_kind text,duty_date date,slot_time text)
language plpgsql security definer set search_path='' as $$
begin
  if p_not_before is null or p_not_before > now() then return; end if;
  update public.site_visit_auto_duty_notice_queue q set status='uncertain'
    where q.status='sending' and q.claimed_at < now()-interval '10 minutes';
  update public.site_visit_auto_duty_notice_queue q set status='cancelled'
    from public.site_visit_manager_duties d,public.site_visit_automatic_duty_slots a,public.profiles p
    where q.status='pending' and q.duty_id=d.id and a.duty_id=d.id and p.id=q.recipient_id
      and (not p.active or p.id<>d.manager_id
        or (q.notice_kind='assigned' and (d.status<>'scheduled'
          or (a.duty_date+a.slot_time)<=(now() at time zone 'Africa/Accra')
          or not public.site_visit_roster_slot_is_confirmed(a.duty_date,a.site_key,a.slot_time))));
  update public.site_visit_auto_duty_notice_queue q set status='cancelled'
    from public.site_visit_auto_duty_notice_queue original
    where q.status='pending' and q.notice_kind='cancelled' and original.duty_id=q.duty_id
      and original.notice_kind='assigned' and original.status in ('failed','cancelled');

  return query with selected as (
    select q.duty_id,q.notice_kind,a.duty_date,a.slot_time
    from public.site_visit_auto_duty_notice_queue q join public.site_visit_automatic_duty_slots a on a.duty_id=q.duty_id
    where q.status='pending' and q.created_at >= p_not_before
      and (a.duty_date+a.slot_time) > (now() at time zone 'Africa/Accra') and (
      q.notice_kind='assigned' or exists(select 1 from public.site_visit_auto_duty_notice_queue original
        where original.duty_id=q.duty_id and original.notice_kind='assigned' and original.status='accepted'))
    order by q.created_at,q.duty_id,q.notice_kind limit greatest(1,least(coalesce(p_limit,4),4))
    for update of q skip locked
  )
  update public.site_visit_auto_duty_notice_queue q set status='sending',claimed_at=now()
  from selected s where q.duty_id=s.duty_id and q.notice_kind=s.notice_kind
  returning q.duty_id,q.recipient_id,q.notice_kind,s.duty_date,to_char(s.slot_time,'HH24:MI');
end;
$$;
revoke all on function public.site_visit_claim_duty_notices_since(timestamptz,integer) from public,anon,authenticated;
grant execute on function public.site_visit_claim_duty_notices_since(timestamptz,integer) to service_role;

create function public.site_visit_comp_claim_leave_notices_since(p_not_before timestamptz, p_limit integer default 4)
returns setof public.site_visit_comp_leave_notice_queue
language plpgsql security definer set search_path='' as $$
begin
  if p_not_before is null or p_not_before > now() then return; end if;
  update public.site_visit_comp_leave_notice_queue
  set status='uncertain'
  where status='sending' and claimed_at < now()-interval '10 minutes';

  update public.site_visit_comp_leave_notice_queue q set status='cancelled'
  from public.site_visit_comp_leave_requests r, public.profiles p
  where q.status='pending' and q.request_id=r.id and q.recipient_id=p.id
    and (not p.active or
      (q.notice_kind='requested' and (r.status<>'pending' or p.role<>'manager' or p.id=r.manager_id)) or
      (q.notice_kind='approved' and (r.status<>'approved' or p.id<>r.manager_id)));

  return query with claimed as (
    select q.id from public.site_visit_comp_leave_notice_queue q
    join public.site_visit_comp_leave_requests r on r.id=q.request_id
    where q.status='pending' and q.created_at >= p_not_before
      and r.leave_date >= (now() at time zone 'Africa/Accra')::date
    order by q.created_at,q.id limit greatest(1,least(coalesce(p_limit,4),4))
    for update of q skip locked
  )
  update public.site_visit_comp_leave_notice_queue q set status='sending',claimed_at=now()
  from claimed c where c.id=q.id returning q.*;
end;
$$;
revoke all on function public.site_visit_comp_claim_leave_notices_since(timestamptz,integer) from public,anon,authenticated;
grant execute on function public.site_visit_comp_claim_leave_notices_since(timestamptz,integer) to service_role;

revoke execute on function public.site_visit_claim_auto_duty_notices(integer) from service_role;
revoke execute on function public.site_visit_comp_claim_leave_notices(integer) from service_role;
