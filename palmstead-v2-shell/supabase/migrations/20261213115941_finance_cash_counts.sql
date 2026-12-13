-- Physical cash evidence is separate from posted vault movements.
create table public.finance_cash_counts (
  id uuid primary key default gen_random_uuid(),
  vault_id uuid not null references public.finance_vaults(id),
  counted_at timestamptz not null default now(),
  counted_by uuid not null references public.profiles(id),
  denominations jsonb not null check (jsonb_typeof(denominations)='array'),
  counted_total numeric(18,2) not null check (counted_total>=0),
  book_balance numeric(18,2) not null,
  variance numeric(18,2) generated always as (counted_total-book_balance) stored,
  note text not null default '' check (length(note)<=1000),
  status text not null default 'submitted' check (status in ('submitted','signed','voided')),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id),
  review_reason text,
  check ((status='submitted' and reviewed_at is null and reviewed_by is null and review_reason is null)
    or (status in ('signed','voided') and reviewed_at is not null and reviewed_by is not null))
);
create unique index finance_cash_one_open_count on public.finance_cash_counts(vault_id) where status='submitted';
create index finance_cash_counts_register on public.finance_cash_counts(counted_at desc,id);
create table public.finance_cash_count_events (
  id bigint generated always as identity primary key,
  count_id uuid not null references public.finance_cash_counts(id),
  action text not null check (action in ('submitted','signed','voided')),
  actor uuid not null references public.profiles(id),
  at timestamptz not null default now(),
  reason text not null default ''
);
create index finance_cash_count_events_lookup on public.finance_cash_count_events(count_id,id);
alter table public.finance_cash_counts enable row level security;
alter table public.finance_cash_count_events enable row level security;
revoke all on public.finance_cash_counts,public.finance_cash_count_events from anon,authenticated;
grant select on public.finance_cash_counts,public.finance_cash_count_events to authenticated;
create policy finance_cash_counts_read on public.finance_cash_counts for select to authenticated
  using (public.finance_can_view_treasury() or exists(
    select 1 from public.finance_vaults v join public.profiles p on p.id=(select auth.uid())
    where v.id=vault_id and v.custodian_profile_id=p.id and p.active));
create policy finance_cash_count_events_read on public.finance_cash_count_events for select to authenticated
  using (exists(select 1 from public.finance_cash_counts c where c.id=count_id));

create or replace function app_finance_private.guard_cash_count_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op='DELETE' then raise exception 'Cash count evidence cannot be deleted.' using errcode='42501'; end if;
  if (to_jsonb(new)-'status'-'reviewed_at'-'reviewed_by'-'review_reason')
      is distinct from (to_jsonb(old)-'status'-'reviewed_at'-'reviewed_by'-'review_reason')
    or old.status<>'submitted' or new.status not in ('signed','voided') then
    raise exception 'Cash count evidence is immutable; void an open count and recount.' using errcode='42501';
  end if;
  return new;
end;
$$;
create trigger finance_cash_count_guard before update or delete on public.finance_cash_counts
  for each row execute function app_finance_private.guard_cash_count_change();
create trigger finance_cash_count_event_guard before update or delete on public.finance_cash_count_events
  for each row execute function app_finance_private.keep_vault_journal_immutable();
revoke all on function app_finance_private.guard_cash_count_change() from public,anon,authenticated;

-- A custodian can see and count their own vault even without a general treasury role.
create or replace function public.finance_cash_count_vaults()
returns table(id uuid,code text,name text,custodian_name text,book_balance numeric,can_submit boolean,can_review boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_reviewer boolean;
begin
  if v_actor is null or not exists(select 1 from public.profiles p where p.id=v_actor and p.active) then
    raise exception 'Active staff account required.' using errcode='42501'; end if;
  v_reviewer := exists(select 1 from public.profiles p where p.id=v_actor and p.role='manager')
    or exists(select 1 from public.finance_role_assignments a where a.profile_id=v_actor
      and a.finance_role='finance_head' and a.revoked_at is null);
  return query select v.id,v.code,v.name,p.name,
    coalesce(sum(case when l.side='debit' then l.amount else -l.amount end),0)::numeric(18,2),
    (v.custodian_profile_id=v_actor or v_reviewer),v_reviewer
    from public.finance_vaults v
    join public.profiles p on p.id=v.custodian_profile_id
    left join public.finance_vault_lines l on l.vault_id=v.id
    where v.kind='cash' and v.active
      and (v.custodian_profile_id=v_actor or public.finance_can_view_treasury())
    group by v.id,p.name order by v.name;
end;
$$;
revoke all on function public.finance_cash_count_vaults() from public,anon;
grant execute on function public.finance_cash_count_vaults() to authenticated;

create or replace function public.finance_submit_cash_count(p_vault_id uuid,p_denominations jsonb,p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_vault public.finance_vaults%rowtype;
declare v_line jsonb; v_kind text; v_face integer; v_quantity integer;
declare v_seen text[] := array[]::text[]; v_key text; v_cents bigint := 0;
declare v_book numeric(18,2); v_id uuid; v_note text := btrim(coalesce(p_note,''));
begin
  if v_actor is null or not exists(select 1 from public.profiles p where p.id=v_actor and p.active) then
    raise exception 'Active staff account required.' using errcode='42501'; end if;
  select * into v_vault from public.finance_vaults where id=p_vault_id for update;
  if v_vault.id is null or v_vault.kind<>'cash' or not v_vault.active then
    raise exception 'Choose an active cash vault.' using errcode='22023'; end if;
  if v_vault.custodian_profile_id<>v_actor and not (
    exists(select 1 from public.profiles p where p.id=v_actor and p.role='manager')
    or exists(select 1 from public.finance_role_assignments a where a.profile_id=v_actor
      and a.finance_role='finance_head' and a.revoked_at is null)) then
    raise exception 'Only the custodian or Finance reviewer can count this vault.' using errcode='42501'; end if;
  if p_denominations is null or jsonb_typeof(p_denominations)<>'array'
    or jsonb_array_length(p_denominations)>15 or length(v_note)>1000 then
    raise exception 'Invalid denomination list or count note.' using errcode='22023'; end if;
  for v_line in select value from jsonb_array_elements(p_denominations) loop
    v_kind := v_line->>'kind';
    if coalesce(v_line->>'denomination_pesewas','') !~ '^[0-9]{1,5}$'
      or coalesce(v_line->>'quantity','') !~ '^[0-9]{1,7}$' then
      raise exception 'Use whole denomination values and quantities.' using errcode='22023'; end if;
    v_face := (v_line->>'denomination_pesewas')::integer;
    v_quantity := (v_line->>'quantity')::integer;
    if not ((v_kind='note' and v_face=any(array[100,200,500,1000,2000,5000,10000,20000]))
      or (v_kind='coin' and v_face=any(array[1,5,10,20,50,100,200])))
      or v_quantity>1000000 then
      raise exception 'Unknown denomination or excessive quantity.' using errcode='22023'; end if;
    v_key := v_kind||':'||v_face;
    if v_key=any(v_seen) then raise exception 'Duplicate denomination.' using errcode='22023'; end if;
    v_seen := array_append(v_seen,v_key);
    v_cents := v_cents + v_face::bigint*v_quantity::bigint;
  end loop;
  select coalesce(sum(case when l.side='debit' then l.amount else -l.amount end),0)::numeric(18,2)
    into v_book from public.finance_vault_lines l where l.vault_id=p_vault_id;
  if v_cents/100.0>9999999999999999.99 then
    raise exception 'Count is outside the supported amount range.' using errcode='22023'; end if;
  if v_cents<>round(v_book*100)::bigint and length(v_note)<15 then
    raise exception 'Explain a cash difference in at least 15 characters.' using errcode='22023'; end if;
  insert into public.finance_cash_counts(vault_id,counted_by,denominations,counted_total,book_balance,note)
    values(p_vault_id,v_actor,p_denominations,(v_cents::numeric/100)::numeric(18,2),v_book,v_note)
    returning id into v_id;
  insert into public.finance_cash_count_events(count_id,action,actor,reason)
    values(v_id,'submitted',v_actor,v_note);
  return v_id;
end;
$$;
revoke all on function public.finance_submit_cash_count(uuid,jsonb,text) from public,anon;
grant execute on function public.finance_submit_cash_count(uuid,jsonb,text) to authenticated;

create or replace function public.finance_decide_cash_count(p_count_id uuid,p_action text,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_count public.finance_cash_counts%rowtype;
declare v_book numeric(18,2); v_reason text := btrim(coalesce(p_reason,''));
begin
  if v_actor is null or not exists(select 1 from public.profiles p where p.id=v_actor and p.active
    and p.role='manager') and not exists(select 1 from public.finance_role_assignments a
    join public.profiles p on p.id=a.profile_id where a.profile_id=v_actor and p.active
    and a.finance_role='finance_head' and a.revoked_at is null) then
    raise exception 'Management or Finance Head review required.' using errcode='42501'; end if;
  if p_action not in ('signed','voided') or length(v_reason)>1000 then
    raise exception 'Choose sign or void and a note of at most 1000 characters.' using errcode='22023'; end if;
  select * into v_count from public.finance_cash_counts where id=p_count_id;
  if v_count.id is null then raise exception 'Count not found.' using errcode='22023'; end if;
  perform 1 from public.finance_vaults where id=v_count.vault_id for update;
  select * into v_count from public.finance_cash_counts where id=p_count_id for update;
  if v_count.status<>'submitted' or v_count.counted_by=v_actor then
    raise exception 'Only a different reviewer can decide an open count.' using errcode='22023'; end if;
  if (p_action='voided' or v_count.variance<>0) and length(v_reason)<15 then
    raise exception 'Explain the decision in at least 15 characters.' using errcode='22023'; end if;
  if p_action='signed' then
    select coalesce(sum(case when l.side='debit' then l.amount else -l.amount end),0)::numeric(18,2)
      into v_book from public.finance_vault_lines l where l.vault_id=v_count.vault_id;
    if v_book<>v_count.book_balance then
      raise exception 'The vault book moved since this count. Void and recount.' using errcode='22023'; end if;
  end if;
  update public.finance_cash_counts set status=p_action,reviewed_at=now(),reviewed_by=v_actor,
    review_reason=nullif(v_reason,'') where id=p_count_id;
  insert into public.finance_cash_count_events(count_id,action,actor,reason)
    values(p_count_id,p_action,v_actor,v_reason);
end;
$$;
revoke all on function public.finance_decide_cash_count(uuid,text,text) from public,anon;
grant execute on function public.finance_decide_cash_count(uuid,text,text) to authenticated;

create or replace function public.finance_cash_count_detail(p_count_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_count public.finance_cash_counts%rowtype;
declare v_vault public.finance_vaults%rowtype; v_events jsonb;
begin
  if v_actor is null or not exists(select 1 from public.profiles p where p.id=v_actor and p.active) then
    raise exception 'Active staff account required.' using errcode='42501'; end if;
  select * into v_count from public.finance_cash_counts where id=p_count_id;
  if v_count.id is null then raise exception 'Count not found.' using errcode='22023'; end if;
  select * into v_vault from public.finance_vaults where id=v_count.vault_id;
  if v_vault.custodian_profile_id<>v_actor and not public.finance_can_view_treasury() then
    raise exception 'Cash count access denied.' using errcode='42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('action',e.action,'at',e.at,
    'actor',coalesce(p.name,'Finance user'),'reason',e.reason) order by e.id),'[]'::jsonb)
    into v_events from public.finance_cash_count_events e
      left join public.profiles p on p.id=e.actor where e.count_id=p_count_id;
  return jsonb_build_object('id',v_count.id,'vault_id',v_count.vault_id,
    'vault_name',v_vault.name,'vault_code',v_vault.code,
    'custodian',(select p.name from public.profiles p where p.id=v_vault.custodian_profile_id),
    'counted_at',v_count.counted_at,
    'counter',(select p.name from public.profiles p where p.id=v_count.counted_by),
    'denominations',v_count.denominations,'counted_total',v_count.counted_total,
    'book_balance',v_count.book_balance,'variance',v_count.variance,
    'note',v_count.note,'status',v_count.status,
    'reviewed_at',v_count.reviewed_at,
    'reviewer',(select p.name from public.profiles p where p.id=v_count.reviewed_by),
    'review_reason',v_count.review_reason,'events',v_events);
end;
$$;
revoke all on function public.finance_cash_count_detail(uuid) from public,anon;
grant execute on function public.finance_cash_count_detail(uuid) to authenticated;

