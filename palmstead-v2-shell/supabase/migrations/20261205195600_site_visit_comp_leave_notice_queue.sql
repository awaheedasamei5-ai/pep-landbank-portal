-- Notification intents are recorded in the same transaction as the evidence
-- backed request/approval. Installing this migration does not contact a gateway.
create table public.site_visit_comp_leave_notice_queue (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.site_visit_comp_leave_requests(id),
  event_id bigint not null references public.site_visit_comp_leave_events(id),
  recipient_id uuid not null references public.profiles(id),
  notice_kind text not null check (notice_kind in ('requested', 'approved')),
  status text not null default 'pending' check (status in
    ('pending', 'sending', 'accepted', 'delivered', 'failed', 'uncertain', 'cancelled')),
  created_at timestamptz not null default now(),
  constraint site_visit_comp_leave_one_notice_per_recipient unique(request_id, notice_kind, recipient_id)
);
create index site_visit_comp_leave_notice_pending on public.site_visit_comp_leave_notice_queue(created_at,id)
  where status='pending';
alter table public.site_visit_comp_leave_notice_queue enable row level security;
revoke all on public.site_visit_comp_leave_notice_queue from public,anon,authenticated;

create function public.site_visit_comp_enqueue_leave_notice()
returns trigger language plpgsql security definer set search_path='' as $$
declare req public.site_visit_comp_leave_requests%rowtype;
begin
  if new.event_type not in ('requested','approved') then return new; end if;
  select * into req from public.site_visit_comp_leave_requests r where r.id=new.request_id;
  if not found or not req.report_evidence_required or
     (select count(*) from public.site_visit_comp_request_evidence e where e.request_id=req.id)<>2 or
     not exists(select 1 from public.profiles p where p.id=req.manager_id and p.active) then
    return new;
  end if;
  if new.event_type='requested' and req.status='pending' and new.actor_id=req.manager_id then
    insert into public.site_visit_comp_leave_notice_queue(request_id,event_id,recipient_id,notice_kind)
      select req.id,new.id,p.id,'requested' from public.profiles p
      where p.active and p.role='manager' and p.id<>req.manager_id
      on conflict(request_id,notice_kind,recipient_id) do nothing;
  elsif new.event_type='approved' and req.status='approved' and req.decided_by=new.actor_id and
        new.actor_id<>req.manager_id and
        exists(select 1 from public.profiles p where p.id=new.actor_id and p.active and p.role='manager') then
    insert into public.site_visit_comp_leave_notice_queue(request_id,event_id,recipient_id,notice_kind)
      values(req.id,new.id,req.manager_id,'approved')
      on conflict(request_id,notice_kind,recipient_id) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.site_visit_comp_enqueue_leave_notice() from public,anon,authenticated;
create trigger site_visit_comp_leave_notice_on_event after insert on public.site_visit_comp_leave_events
  for each row execute function public.site_visit_comp_enqueue_leave_notice();

-- The scheduled worker is deliberately separate and opt-in. Never retry a
-- claim with unknown provider acceptance: a crash might occur after sending.
alter table public.site_visit_comp_leave_notice_queue
  add column claimed_at timestamptz,
  add column provider_reference text;
grant select on public.site_visit_comp_leave_notice_queue to service_role;
grant update(status,provider_reference) on public.site_visit_comp_leave_notice_queue to service_role;

create function public.site_visit_comp_claim_leave_notices(p_limit integer default 4)
returns setof public.site_visit_comp_leave_notice_queue
language plpgsql security definer set search_path='' as $$
begin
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
    where q.status='pending'
    order by q.created_at,q.id limit greatest(1,least(coalesce(p_limit,4),4))
    for update of q skip locked
  )
  update public.site_visit_comp_leave_notice_queue q set status='sending',claimed_at=now()
  from claimed c where c.id=q.id returning q.*;
end;
$$;
revoke all on function public.site_visit_comp_claim_leave_notices(integer) from public,anon,authenticated;
grant execute on function public.site_visit_comp_claim_leave_notices(integer) to service_role;
