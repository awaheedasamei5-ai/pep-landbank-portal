-- A signed cash difference opens an investigation. This never posts cash.
create table public.finance_cash_variance_cases (
  id uuid primary key default gen_random_uuid(),
  count_id uuid not null unique references public.finance_cash_counts(id),
  status text not null default 'open' check (status in ('open','closed')),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid references public.profiles(id),
  resolution_count_id uuid references public.finance_cash_counts(id),
  resolution_reason text,
  check ((status='open' and closed_at is null and closed_by is null
      and resolution_count_id is null and resolution_reason is null)
    or (status='closed' and closed_at is not null and closed_by is not null
      and resolution_count_id is not null and length(btrim(resolution_reason))>=15))
);
create index finance_cash_variance_queue on public.finance_cash_variance_cases(status,opened_at desc);
create table public.finance_cash_variance_events (
  id bigint generated always as identity primary key,
  case_id uuid not null references public.finance_cash_variance_cases(id),
  action text not null check (action in ('opened','note','closed')),
  actor uuid not null references public.profiles(id),
  at timestamptz not null default now(),
  note text not null check (length(btrim(note)) between 10 and 2000)
);
create index finance_cash_variance_events_case on public.finance_cash_variance_events(case_id,id);
alter table public.finance_cash_variance_cases enable row level security;
alter table public.finance_cash_variance_events enable row level security;
revoke all on public.finance_cash_variance_cases,public.finance_cash_variance_events from anon,authenticated;
grant select on public.finance_cash_variance_cases,public.finance_cash_variance_events to authenticated;
create policy finance_cash_variance_case_read on public.finance_cash_variance_cases for select to authenticated
  using (exists(select 1 from public.finance_cash_counts c where c.id=count_id));
create policy finance_cash_variance_event_read on public.finance_cash_variance_events for select to authenticated
  using (exists(select 1 from public.finance_cash_variance_cases c where c.id=case_id));

create or replace function app_finance_private.guard_cash_variance_case()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op='DELETE' then raise exception 'Cash variance investigations cannot be deleted.' using errcode='42501'; end if;
  if (to_jsonb(new)-'status'-'closed_at'-'closed_by'-'resolution_count_id'-'resolution_reason')
      is distinct from (to_jsonb(old)-'status'-'closed_at'-'closed_by'-'resolution_count_id'-'resolution_reason')
    or old.status<>'open' or new.status<>'closed' then
    raise exception 'Cash variance evidence is immutable.' using errcode='42501';
  end if;
  return new;
end;
$$;
create trigger finance_cash_variance_case_guard before update or delete on public.finance_cash_variance_cases
  for each row execute function app_finance_private.guard_cash_variance_case();
create trigger finance_cash_variance_event_guard before update or delete on public.finance_cash_variance_events
  for each row execute function app_finance_private.keep_vault_journal_immutable();
revoke all on function app_finance_private.guard_cash_variance_case() from public,anon,authenticated;

create or replace function app_finance_private.open_cash_variance_case()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_case uuid;
begin
  if new.status='signed' and new.variance<>0 and old.status='submitted' then
    insert into public.finance_cash_variance_cases(count_id) values(new.id)
      on conflict (count_id) do nothing returning id into v_case;
    if v_case is not null then
      insert into public.finance_cash_variance_events(case_id,action,actor,note)
        values(v_case,'opened',new.reviewed_by,
          'Signed cash count differs from the captured book balance. ' ||
          coalesce(nullif(btrim(new.review_reason),''),'Independent review recorded.'));
    end if;
  end if;
  return new;
end;
$$;
create trigger finance_cash_variance_open after update of status on public.finance_cash_counts
  for each row execute function app_finance_private.open_cash_variance_case();
revoke all on function app_finance_private.open_cash_variance_case() from public,anon,authenticated;

create or replace function public.finance_cash_variance_add_note(p_case_id uuid,p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_case public.finance_cash_variance_cases%rowtype;
declare v_vault uuid; v_note text := btrim(coalesce(p_note,''));
begin
  if v_actor is null or not exists(select 1 from public.profiles p where p.id=v_actor and p.active) then
    raise exception 'Active staff account required.' using errcode='42501'; end if;
  if length(v_note) not between 10 and 2000 then
    raise exception 'Write an investigation note of 10 to 2000 characters.' using errcode='22023'; end if;
  select * into v_case from public.finance_cash_variance_cases where id=p_case_id for update;
  if v_case.id is null then raise exception 'Investigation not found.' using errcode='22023'; end if;
  select c.vault_id into v_vault from public.finance_cash_counts c where c.id=v_case.count_id;
  if not app_finance_private.can_read_cash_count(v_vault) then
    raise exception 'Investigation access denied.' using errcode='42501'; end if;
  if v_case.status<>'open' then raise exception 'This investigation is closed.' using errcode='22023'; end if;
  insert into public.finance_cash_variance_events(case_id,action,actor,note)
    values(p_case_id,'note',v_actor,v_note);
end;
$$;
revoke all on function public.finance_cash_variance_add_note(uuid,text) from public,anon;
grant execute on function public.finance_cash_variance_add_note(uuid,text) to authenticated;

create or replace function public.finance_cash_variance_close(p_case_id uuid,p_resolution_count_id uuid,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_case public.finance_cash_variance_cases%rowtype;
declare v_origin public.finance_cash_counts%rowtype; v_followup public.finance_cash_counts%rowtype;
declare v_reason text := btrim(coalesce(p_reason,''));
begin
  if v_actor is null or not exists(select 1 from public.profiles p where p.id=v_actor and p.active
      and p.role='manager') and not exists(select 1 from public.finance_role_assignments a
      join public.profiles p on p.id=a.profile_id where a.profile_id=v_actor and p.active
        and a.finance_role='finance_head' and a.revoked_at is null) then
    raise exception 'Management or Finance Head review required.' using errcode='42501'; end if;
  if length(v_reason) not between 15 and 2000 then
    raise exception 'Explain the resolution in 15 to 2000 characters.' using errcode='22023'; end if;
  select * into v_case from public.finance_cash_variance_cases where id=p_case_id for update;
  if v_case.id is null or v_case.status<>'open' then
    raise exception 'Choose an open investigation.' using errcode='22023'; end if;
  select * into v_origin from public.finance_cash_counts where id=v_case.count_id;
  select * into v_followup from public.finance_cash_counts where id=p_resolution_count_id;
  if v_origin.counted_by=v_actor or v_followup.id is null
    or v_followup.vault_id<>v_origin.vault_id
    or v_followup.status<>'signed' or v_followup.variance<>0
    or v_followup.counted_at<=v_origin.counted_at
    or v_followup.counted_by=v_actor then
    raise exception 'Resolution requires a later, independently signed, balanced count of the same vault.' using errcode='22023';
  end if;
  update public.finance_cash_variance_cases set status='closed',closed_at=now(),closed_by=v_actor,
    resolution_count_id=p_resolution_count_id,resolution_reason=v_reason where id=p_case_id;
  insert into public.finance_cash_variance_events(case_id,action,actor,note)
    values(p_case_id,'closed',v_actor,v_reason);
end;
$$;
revoke all on function public.finance_cash_variance_close(uuid,uuid,text) from public,anon;
grant execute on function public.finance_cash_variance_close(uuid,uuid,text) to authenticated;

create or replace function public.finance_cash_variance_detail(p_case_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_case public.finance_cash_variance_cases%rowtype;
declare v_origin public.finance_cash_counts%rowtype; v_events jsonb;
begin
  if v_actor is null or not exists(select 1 from public.profiles p where p.id=v_actor and p.active) then
    raise exception 'Active staff account required.' using errcode='42501'; end if;
  select * into v_case from public.finance_cash_variance_cases where id=p_case_id;
  if v_case.id is null then raise exception 'Investigation not found.' using errcode='22023'; end if;
  select * into v_origin from public.finance_cash_counts where id=v_case.count_id;
  if not app_finance_private.can_read_cash_count(v_origin.vault_id) then
    raise exception 'Investigation access denied.' using errcode='42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('action',e.action,'at',e.at,
    'actor',coalesce(p.name,'Finance user'),'note',e.note) order by e.id),'[]'::jsonb)
    into v_events from public.finance_cash_variance_events e
    left join public.profiles p on p.id=e.actor where e.case_id=p_case_id;
  return jsonb_build_object('id',v_case.id,'status',v_case.status,'opened_at',v_case.opened_at,
    'closed_at',v_case.closed_at,'closer',(select p.name from public.profiles p where p.id=v_case.closed_by),
    'resolution_reason',v_case.resolution_reason,
    'original',public.finance_cash_count_detail(v_case.count_id),
    'followup',case when v_case.resolution_count_id is null then null
      else public.finance_cash_count_detail(v_case.resolution_count_id) end,
    'events',v_events);
end;
$$;
revoke all on function public.finance_cash_variance_detail(uuid) from public,anon;
grant execute on function public.finance_cash_variance_detail(uuid) to authenticated;

