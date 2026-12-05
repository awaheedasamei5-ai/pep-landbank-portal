-- Existing requests keep their original approval route. New requests require
-- General Management after HOD screening (or directly when no HOD applies),
-- then a separate Finance Head commitment decision. Approval is not payment.
alter table public.finance_requests add column workflow_version integer not null default 2
  check (workflow_version in (1,2));
update public.finance_requests set workflow_version=1;

alter table public.finance_requests drop constraint finance_requests_status_check;
alter table public.finance_requests add constraint finance_requests_status_check check
  (status in ('draft','hod_review','management_review','finance_review','returned','approved','rejected','cancelled'));
alter table public.finance_request_events drop constraint finance_request_events_event_type_check;
alter table public.finance_request_events add constraint finance_request_events_event_type_check check
  (event_type in ('created','edited','submitted','hod_forwarded','management_forwarded','finance_approved','returned','rejected','cancelled'));

alter table public.finance_requests drop constraint finance_request_approval_snapshot_check;
alter table public.finance_requests add constraint finance_request_approval_snapshot_check check (
  (approved_at is null and approved_by is null and approved_budget_id is null and approved_budget_revision is null)
  or (approved_at is not null and approved_by is not null and
    ((route='direct_finance' and approved_budget_id is null and approved_budget_revision is null)
      or (route='department' and
        ((approved_budget_id is not null and approved_budget_revision is not null)
          or (workflow_version=2 and approved_budget_id is null and approved_budget_revision is null))))));

create or replace function app_finance_private.capture_request_approval()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_budget public.finance_budgets%rowtype;
begin
  if old.approved_at is not null and
    (new.approved_at is distinct from old.approved_at or new.approved_by is distinct from old.approved_by
      or new.approved_budget_id is distinct from old.approved_budget_id
      or new.approved_budget_revision is distinct from old.approved_budget_revision) then
    raise exception 'Approval evidence cannot be changed.' using errcode='23514';
  end if;
  if new.status='approved' and old.status is distinct from 'approved' then
    new.approved_by:=auth.uid(); new.approved_at:=now();
    if new.department_id is not null then
      select * into v_budget from public.finance_budgets where department_id=new.department_id
        and fiscal_year=extract(year from new.needed_by)::integer
        and lower(btrim(category))=lower(btrim(new.category)) and status='active';
      if not found and new.workflow_version=1 then
        raise exception 'Active budget missing at approval.' using errcode='23514'; end if;
      if found then new.approved_budget_id:=v_budget.id; new.approved_budget_revision:=v_budget.revision; end if;
    end if;
  end if;
  return new;
end;
$$;

-- Staff with no department assignment use the direct route. Management can
-- still explicitly exempt a department member from HOD screening.
create or replace function public.finance_save_request(p_request_id uuid,p_category text,p_purpose text,
  p_amount numeric,p_needed_by date,p_expected_revision integer default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_id uuid; v_request public.finance_requests%rowtype;
  v_department uuid; v_direct boolean;
begin
  if v_actor is null or not exists(select 1 from public.profiles where id=v_actor and active) then
    raise exception 'Active staff access required.' using errcode='42501'; end if;
  if p_amount is null or p_amount<=0 or length(btrim(coalesce(p_category,''))) not between 2 and 80
    or length(btrim(coalesce(p_purpose,''))) not between 8 and 2000 or p_needed_by is null then
    raise exception 'Enter a valid category, purpose, amount and needed date.' using errcode='22023'; end if;
  if p_request_id is null then
    select exists(select 1 from public.finance_direct_routes where profile_id=v_actor) into v_direct;
    if not v_direct then
      select d.department_id into v_department from public.finance_staff_departments d
        join public.finance_departments f on f.id=d.department_id and f.active
        where d.profile_id=v_actor and d.ended_at is null;
      if v_department is null then v_direct:=true; end if;
    end if;
    insert into public.finance_requests(requester_id,department_id,route,category,purpose,amount,needed_by)
      values(v_actor,v_department,case when v_direct then 'direct_finance' else 'department' end,
        btrim(p_category),btrim(p_purpose),p_amount,p_needed_by) returning id into v_id;
    insert into public.finance_request_events(request_id,actor_id,event_type,to_status,request_revision)
      values(v_id,v_actor,'created','draft',1);
  else
    select * into v_request from public.finance_requests where id=p_request_id for update;
    if not found or v_request.requester_id<>v_actor or v_request.status not in ('draft','returned')
      or p_expected_revision is distinct from v_request.revision then
      raise exception 'Request changed or cannot be edited.' using errcode='40001'; end if;
    update public.finance_requests set category=btrim(p_category),purpose=btrim(p_purpose),amount=p_amount,
      needed_by=p_needed_by,revision=revision+1,updated_at=now() where id=p_request_id;
    insert into public.finance_request_events(request_id,actor_id,event_type,from_status,to_status,request_revision)
      values(p_request_id,v_actor,'edited',v_request.status,v_request.status,v_request.revision+1);
    v_id:=p_request_id;
  end if;
  return v_id;
end;
$$;
revoke all on function public.finance_save_request(uuid,text,text,numeric,date,integer) from public,anon;
grant execute on function public.finance_save_request(uuid,text,text,numeric,date,integer) to authenticated;

create or replace function public.finance_transition_request(p_request_id uuid,p_action text,
  p_expected_revision integer,p_note text default '')
returns text language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_request public.finance_requests%rowtype;
  v_status text; v_event text; v_budget numeric; v_committed numeric;
begin
  if v_actor is null or not exists(select 1 from public.profiles where id=v_actor and active) then
    raise exception 'Active staff access required.' using errcode='42501'; end if;
  select * into v_request from public.finance_requests where id=p_request_id for update;
  if not found or p_expected_revision is distinct from v_request.revision then
    raise exception 'Request changed. Reload it before acting.' using errcode='40001'; end if;
  if p_action='submit' and v_request.status in ('draft','returned') and v_actor=v_request.requester_id then
    v_status:=case when v_request.route='direct_finance' then
      case when v_request.workflow_version=2 then 'management_review' else 'finance_review' end
      else 'hod_review' end;
    v_event:='submitted';
    if v_request.route='department' and not exists(select 1 from public.finance_role_assignments a
      join public.profiles p on p.id=a.profile_id where a.department_id=v_request.department_id
        and a.finance_role='department_head' and a.revoked_at is null and p.active and a.profile_id<>v_actor) then
      raise exception 'A separate active Head of Department is required.' using errcode='42501'; end if;
  elsif p_action='cancel' and v_request.status in ('draft','returned','hod_review','management_review','finance_review')
    and v_actor=v_request.requester_id then v_status:='cancelled'; v_event:='cancelled';
  elsif p_action in ('forward','return','reject') and v_request.status='hod_review'
    and v_actor<>v_request.requester_id and exists(select 1 from public.finance_role_assignments a
      where a.profile_id=v_actor and a.finance_role='department_head'
        and a.department_id=v_request.department_id and a.revoked_at is null) then
    v_status:=case p_action when 'forward' then
      case when v_request.workflow_version=2 then 'management_review' else 'finance_review' end
      when 'return' then 'returned' else 'rejected' end;
    v_event:=case p_action when 'forward' then 'hod_forwarded' when 'return' then 'returned' else 'rejected' end;
  elsif p_action in ('forward','return','reject') and v_request.status='management_review'
    and v_request.workflow_version=2 and v_actor<>v_request.requester_id
    and exists(select 1 from public.profiles p where p.id=v_actor and p.active and p.role='manager')
    and not exists(select 1 from public.finance_request_events e where e.request_id=p_request_id
      and e.event_type='hod_forwarded' and e.actor_id=v_actor and e.id=(select max(id)
        from public.finance_request_events where request_id=p_request_id and event_type='hod_forwarded')) then
    v_status:=case p_action when 'forward' then 'finance_review' when 'return' then 'returned' else 'rejected' end;
    v_event:=case p_action when 'forward' then 'management_forwarded' when 'return' then 'returned' else 'rejected' end;
  elsif p_action in ('approve','return','reject') and v_request.status='finance_review'
    and v_actor<>v_request.requester_id and exists(select 1 from public.finance_role_assignments a
      where a.profile_id=v_actor and a.finance_role='finance_head' and a.revoked_at is null)
    and (v_request.workflow_version=1 or not exists(select 1 from public.finance_request_events e
      where e.request_id=p_request_id and e.event_type='management_forwarded' and e.actor_id=v_actor
        and e.id=(select max(id) from public.finance_request_events where request_id=p_request_id
          and event_type='management_forwarded'))) then
    v_status:=case p_action when 'approve' then 'approved' when 'return' then 'returned' else 'rejected' end;
    v_event:=case p_action when 'approve' then 'finance_approved' when 'return' then 'returned' else 'rejected' end;
    if p_action='approve' and v_request.department_id is not null then
      perform pg_advisory_xact_lock(hashtextextended(v_request.department_id::text ||
        extract(year from v_request.needed_by)::integer::text || lower(btrim(v_request.category)),0));
      select amount into v_budget from public.finance_budgets where department_id=v_request.department_id
        and fiscal_year=extract(year from v_request.needed_by)::integer
        and lower(btrim(category))=lower(btrim(v_request.category)) and status='active';
      if v_budget is null and v_request.workflow_version=1 then
        raise exception 'An active budget for this department, category and year is required.' using errcode='23514'; end if;
      if v_budget is not null then
        select coalesce(sum(amount),0) into v_committed from public.finance_requests
          where department_id=v_request.department_id and extract(year from needed_by)=extract(year from v_request.needed_by)
            and lower(btrim(category))=lower(btrim(v_request.category)) and status='approved';
        if v_committed+v_request.amount>v_budget then
          raise exception 'Budget exceeded. Revise the budget or return the request.' using errcode='23514'; end if;
      end if;
    end if;
  else raise exception 'Action is not allowed for your role or this request state.' using errcode='42501'; end if;
  if p_action in ('return','reject') and length(btrim(coalesce(p_note,'')))<3 then
    raise exception 'Give a reason for this decision.' using errcode='22023'; end if;
  update public.finance_requests set status=v_status,revision=revision+1,updated_at=now(),
    submitted_at=case when p_action='submit' then now() else submitted_at end where id=p_request_id;
  insert into public.finance_request_events(request_id,actor_id,event_type,from_status,to_status,request_revision,note)
    values(p_request_id,v_actor,v_event,v_request.status,v_status,v_request.revision+1,btrim(coalesce(p_note,'')));
  return v_status;
end;
$$;
revoke all on function public.finance_transition_request(uuid,text,integer,text) from public,anon;
grant execute on function public.finance_transition_request(uuid,text,integer,text) to authenticated;
