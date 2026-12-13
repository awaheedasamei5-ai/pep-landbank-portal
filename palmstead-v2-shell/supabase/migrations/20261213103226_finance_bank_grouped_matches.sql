-- Active grouped clearance. The immutable vault book and legacy one-to-one links remain intact.
create table public.finance_bank_match_allocations (
  statement_line_id uuid not null references public.finance_bank_statement_lines(id),
  vault_line_id uuid not null unique references public.finance_vault_lines(id),
  allocation_order integer not null check (allocation_order between 1 and 20),
  matched_by uuid not null references public.profiles(id),
  matched_at timestamptz not null default clock_timestamp(),
  primary key (statement_line_id, vault_line_id),
  unique (statement_line_id, allocation_order)
);
create index finance_bank_match_allocations_statement_idx
  on public.finance_bank_match_allocations(statement_line_id, allocation_order);
alter table public.finance_bank_match_allocations enable row level security;
revoke all on public.finance_bank_match_allocations from anon, authenticated;
grant select on public.finance_bank_match_allocations to authenticated;
create policy finance_bank_match_allocations_read on public.finance_bank_match_allocations
  for select to authenticated using (public.finance_can_view_treasury());

create or replace function app_finance_private.reject_cross_bank_match()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'finance_bank_match_allocations' then
    if exists(select 1 from public.finance_bank_statement_lines s
      where s.id=new.statement_line_id and s.matched_vault_line_id is not null)
      or exists(select 1 from public.finance_bank_statement_lines s
        where s.matched_vault_line_id=new.vault_line_id) then
      raise exception 'A bank or book row already has an active match.' using errcode='23505';
    end if;
  elsif new.matched_vault_line_id is not null and (
    exists(select 1 from public.finance_bank_match_allocations a
      where a.statement_line_id=new.id or a.vault_line_id=new.matched_vault_line_id)) then
    raise exception 'A bank or book row already has an active grouped match.' using errcode='23505';
  end if;
  return new;
end;
$$;
create trigger finance_bank_allocation_cross_match before insert or update
  on public.finance_bank_match_allocations for each row
  execute function app_finance_private.reject_cross_bank_match();
create trigger finance_bank_legacy_cross_match before insert or update of matched_vault_line_id
  on public.finance_bank_statement_lines for each row
  execute function app_finance_private.reject_cross_bank_match();
revoke all on function app_finance_private.reject_cross_bank_match() from public, anon, authenticated;

create or replace function public.finance_bank_batch_candidates(p_statement_line_id uuid)
returns table(id uuid, posted_at timestamptz, evidence_reference text, amount numeric)
language plpgsql stable security definer set search_path = '' as $$
declare v_line public.finance_bank_statement_lines%rowtype; v_vault_id uuid;
begin
  if not public.finance_can_view_treasury() then
    raise exception 'Finance access required.' using errcode='42501'; end if;
  select * into v_line from public.finance_bank_statement_lines where finance_bank_statement_lines.id=p_statement_line_id;
  if v_line.id is null or v_line.matched_vault_line_id is not null
    or exists(select 1 from public.finance_bank_match_allocations a where a.statement_line_id=v_line.id) then return; end if;
  select s.vault_id into v_vault_id from public.finance_bank_statements s where s.id=v_line.statement_id;
  return query select l.id,j.posted_at,j.evidence_reference,
      (case when l.side='debit' then l.amount else -l.amount end)::numeric
    from public.finance_vault_lines l join public.finance_vault_journals j on j.id=l.journal_id
    where l.vault_id=v_vault_id
      and sign(case when l.side='debit' then l.amount else -l.amount end)=sign(v_line.amount)
      and l.amount<=abs(v_line.amount)
      and abs(j.posted_at::date-v_line.transaction_date)<=31
      and j.reversal_of is null
      and not exists(select 1 from public.finance_vault_journals r where r.reversal_of=j.id)
      and not exists(select 1 from public.finance_bank_statement_lines s where s.matched_vault_line_id=l.id)
      and not exists(select 1 from public.finance_bank_match_allocations a where a.vault_line_id=l.id)
    order by abs(j.posted_at::date-v_line.transaction_date),j.posted_at desc,l.id
    limit 100;
end;
$$;
revoke all on function public.finance_bank_batch_candidates(uuid) from public, anon;
grant execute on function public.finance_bank_batch_candidates(uuid) to authenticated;

create or replace function public.finance_match_bank_statement_batch(p_statement_line_id uuid,p_vault_line_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app_finance_private.require_reconciler();
declare v_line public.finance_bank_statement_lines%rowtype; v_statement_id uuid; v_vault_id uuid;
declare v_count integer; v_total numeric(18,2); v_valid boolean;
begin
  if coalesce(cardinality(p_vault_line_ids),0) not between 2 and 20
    or cardinality(p_vault_line_ids) <> (select count(distinct x) from unnest(p_vault_line_ids) x)
    or array_position(p_vault_line_ids,null) is not null then
    raise exception 'Choose 2 to 20 different recorded movements.' using errcode='22023'; end if;
  select statement_id into v_statement_id from public.finance_bank_statement_lines where id=p_statement_line_id;
  if v_statement_id is null then raise exception 'Statement line not found.' using errcode='22023'; end if;
  select vault_id into v_vault_id from public.finance_bank_statements where id=v_statement_id for update;
  if (select e.action from public.finance_bank_close_events e
    where e.statement_id=v_statement_id order by e.event_seq desc limit 1)='closed' then
    raise exception 'Reopen the closed statement before changing matches.' using errcode='22023'; end if;
  select * into v_line from public.finance_bank_statement_lines where id=p_statement_line_id for update;
  if v_line.matched_vault_line_id is not null
    or exists(select 1 from public.finance_bank_match_allocations a where a.statement_line_id=v_line.id) then
    raise exception 'Choose an unmatched statement line.' using errcode='22023'; end if;
  perform 1 from public.finance_vault_lines l where l.id=any(p_vault_line_ids) order by l.id for update;
  select count(*),coalesce(sum(case when l.side='debit' then l.amount else -l.amount end),0)::numeric(18,2),
    coalesce(bool_and(l.vault_id=v_vault_id
      and sign(case when l.side='debit' then l.amount else -l.amount end)=sign(v_line.amount)
      and abs(j.posted_at::date-v_line.transaction_date)<=31
      and j.reversal_of is null
      and not exists(select 1 from public.finance_vault_journals r where r.reversal_of=j.id)
      and not exists(select 1 from public.finance_bank_statement_lines s where s.matched_vault_line_id=l.id)
      and not exists(select 1 from public.finance_bank_match_allocations a where a.vault_line_id=l.id)),false)
    into v_count,v_total,v_valid
    from public.finance_vault_lines l join public.finance_vault_journals j on j.id=l.journal_id
    where l.id=any(p_vault_line_ids);
  if v_count<>cardinality(p_vault_line_ids) or not v_valid or v_total<>v_line.amount then
    raise exception 'Selected book movements must be unused, valid and exactly equal the bank amount.' using errcode='22023'; end if;
  insert into public.finance_bank_match_allocations(statement_line_id,vault_line_id,allocation_order,matched_by)
    select p_statement_line_id,x.id,x.ordinality,v_actor from unnest(p_vault_line_ids) with ordinality x(id,ordinality);
  insert into public.finance_bank_match_events(statement_line_id,vault_line_id,action,acted_by)
    select p_statement_line_id,x,'matched',v_actor from unnest(p_vault_line_ids) x;
end;
$$;
revoke all on function public.finance_match_bank_statement_batch(uuid,uuid[]) from public,anon;
grant execute on function public.finance_match_bank_statement_batch(uuid,uuid[]) to authenticated;

-- Make existing one-to-one matching aware of active groups and serialize book-row use.
create or replace function public.finance_match_bank_statement_line(p_statement_line_id uuid,p_vault_line_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app_finance_private.require_reconciler();
declare v_line public.finance_bank_statement_lines%rowtype; v_statement_id uuid;
declare v_vault_id uuid; v_book_vault uuid; v_amount numeric(18,2); v_journal_date date; v_journal_id uuid;
begin
  select statement_id into v_statement_id from public.finance_bank_statement_lines where id=p_statement_line_id;
  if v_statement_id is null then raise exception 'Statement line not found.' using errcode='22023'; end if;
  select vault_id into v_vault_id from public.finance_bank_statements where id=v_statement_id for update;
  if (select e.action from public.finance_bank_close_events e
    where e.statement_id=v_statement_id order by e.event_seq desc limit 1)='closed' then
    raise exception 'Reopen the closed statement before changing matches.' using errcode='22023'; end if;
  select * into v_line from public.finance_bank_statement_lines where id=p_statement_line_id for update;
  if v_line.matched_vault_line_id is not null
    or exists(select 1 from public.finance_bank_match_allocations a where a.statement_line_id=v_line.id) then
    raise exception 'Choose an unmatched statement line.' using errcode='22023'; end if;
  perform 1 from public.finance_vault_lines l where l.id=p_vault_line_id for update;
  select l.vault_id,case when l.side='debit' then l.amount else -l.amount end,j.posted_at::date,j.id
    into v_book_vault,v_amount,v_journal_date,v_journal_id
    from public.finance_vault_lines l join public.finance_vault_journals j on j.id=l.journal_id
    where l.id=p_vault_line_id;
  if v_book_vault is null or v_book_vault<>v_vault_id or v_amount<>v_line.amount
    or abs(v_journal_date-v_line.transaction_date)>31 then
    raise exception 'Vault, signed amount or date does not match.' using errcode='22023'; end if;
  if exists(select 1 from public.finance_vault_journals j where j.id=v_journal_id
    and (j.reversal_of is not null or exists(select 1 from public.finance_vault_journals r
      where r.reversal_of=j.id))) then
    raise exception 'A reversed book movement cannot be matched.' using errcode='22023'; end if;
  if exists(select 1 from public.finance_bank_statement_lines s where s.matched_vault_line_id=p_vault_line_id)
    or exists(select 1 from public.finance_bank_match_allocations a where a.vault_line_id=p_vault_line_id) then
    raise exception 'This book entry is already matched.' using errcode='23505'; end if;
  update public.finance_bank_statement_lines set matched_vault_line_id=p_vault_line_id,
    matched_at=now(),matched_by=v_actor where id=p_statement_line_id;
  insert into public.finance_bank_match_events(statement_line_id,vault_line_id,action,acted_by)
    values(p_statement_line_id,p_vault_line_id,'matched',v_actor);
end;
$$;
revoke all on function public.finance_match_bank_statement_line(uuid,uuid) from public,anon;
grant execute on function public.finance_match_bank_statement_line(uuid,uuid) to authenticated;

create or replace function public.finance_unmatch_bank_statement_line(p_statement_line_id uuid,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app_finance_private.require_reconciler();
declare v_line public.finance_bank_statement_lines%rowtype; v_statement_id uuid;
declare v_reason text := btrim(coalesce(p_reason,''));
begin
  if not exists(select 1 from public.profiles p where p.id=v_actor and p.active and p.role='manager')
    and not exists(select 1 from public.finance_role_assignments a where a.profile_id=v_actor
      and a.finance_role='finance_head' and a.revoked_at is null) then
    raise exception 'Management or Finance Head must approve a match correction.' using errcode='42501'; end if;
  if length(v_reason) not between 12 and 500 then
    raise exception 'Explain the correction in 12 to 500 characters.' using errcode='22023'; end if;
  select statement_id into v_statement_id from public.finance_bank_statement_lines where id=p_statement_line_id;
  if v_statement_id is null then raise exception 'Statement line not found.' using errcode='22023'; end if;
  perform 1 from public.finance_bank_statements where id=v_statement_id for update;
  if (select e.action from public.finance_bank_close_events e
    where e.statement_id=v_statement_id order by e.event_seq desc limit 1)='closed' then
    raise exception 'Reopen the closed statement before changing matches.' using errcode='22023'; end if;
  select * into v_line from public.finance_bank_statement_lines where id=p_statement_line_id for update;
  if v_line.matched_vault_line_id is null
    and not exists(select 1 from public.finance_bank_match_allocations a where a.statement_line_id=v_line.id) then
    raise exception 'This statement line has no active match to correct.' using errcode='22023'; end if;
  if v_line.matched_vault_line_id is not null then
    update public.finance_bank_statement_lines set matched_vault_line_id=null,matched_at=null,matched_by=null
      where id=p_statement_line_id;
    insert into public.finance_bank_match_events(statement_line_id,vault_line_id,action,reason,acted_by)
      values(p_statement_line_id,v_line.matched_vault_line_id,'unmatched',v_reason,v_actor);
  else
    insert into public.finance_bank_match_events(statement_line_id,vault_line_id,action,reason,acted_by)
      select p_statement_line_id,a.vault_line_id,'unmatched',v_reason,v_actor
      from public.finance_bank_match_allocations a where a.statement_line_id=p_statement_line_id;
    delete from public.finance_bank_match_allocations where statement_line_id=p_statement_line_id;
  end if;
end;
$$;
revoke all on function public.finance_unmatch_bank_statement_line(uuid,text) from public,anon;
grant execute on function public.finance_unmatch_bank_statement_line(uuid,text) to authenticated;

create or replace function public.finance_bank_statement_status_for(p_ids uuid[])
returns table(statement_id uuid,total_rows bigint,unresolved_rows bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.finance_can_view_treasury() then
    raise exception 'Finance access required.' using errcode='42501'; end if;
  if coalesce(cardinality(p_ids),0)>20 then
    raise exception 'At most 20 statement IDs may be requested.' using errcode='22023'; end if;
  return query select s.id,count(l.id),count(l.id) filter(where l.matched_vault_line_id is null
      and not exists(select 1 from public.finance_bank_match_allocations a where a.statement_line_id=l.id))
    from public.finance_bank_statements s
    left join public.finance_bank_statement_lines l on l.statement_id=s.id
    where s.id=any(p_ids) group by s.id;
end;
$$;
revoke all on function public.finance_bank_statement_status_for(uuid[]) from public,anon;
grant execute on function public.finance_bank_statement_status_for(uuid[]) to authenticated;

create or replace function public.finance_bank_match_candidates(p_statement_line_id uuid)
returns table(id uuid,posted_at timestamptz,evidence_reference text)
language plpgsql stable security definer set search_path = '' as $$
declare v_line public.finance_bank_statement_lines%rowtype; v_vault_id uuid;
begin
  if not public.finance_can_view_treasury() then
    raise exception 'Finance access required.' using errcode='42501'; end if;
  select * into v_line from public.finance_bank_statement_lines where finance_bank_statement_lines.id=p_statement_line_id;
  if v_line.id is null or v_line.matched_vault_line_id is not null
    or exists(select 1 from public.finance_bank_match_allocations a where a.statement_line_id=v_line.id) then return; end if;
  select s.vault_id into v_vault_id from public.finance_bank_statements s where s.id=v_line.statement_id;
  return query select l.id,j.posted_at,j.evidence_reference
    from public.finance_vault_lines l join public.finance_vault_journals j on j.id=l.journal_id
    where l.vault_id=v_vault_id
      and (case when l.side='debit' then l.amount else -l.amount end)=v_line.amount
      and abs(j.posted_at::date-v_line.transaction_date)<=31
      and j.reversal_of is null
      and not exists(select 1 from public.finance_vault_journals r where r.reversal_of=j.id)
      and not exists(select 1 from public.finance_bank_statement_lines s where s.matched_vault_line_id=l.id)
      and not exists(select 1 from public.finance_bank_match_allocations a where a.vault_line_id=l.id)
    order by abs(j.posted_at::date-v_line.transaction_date),j.posted_at desc,l.id limit 100;
end;
$$;
revoke all on function public.finance_bank_match_candidates(uuid) from public,anon;
grant execute on function public.finance_bank_match_candidates(uuid) to authenticated;

-- Preserve the released report as a private base, then replace the public read model.
alter function public.finance_bank_statement_report(uuid) set schema app_finance_private;
revoke all on function app_finance_private.finance_bank_statement_report(uuid) from public,anon,authenticated;
create or replace function public.finance_bank_statement_report(p_statement_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_base jsonb; v_groups jsonb; v_lines jsonb; v_uncleared_rows jsonb;
declare v_group_count bigint; v_bad_group_count bigint; v_unresolved bigint; v_invalid bigint;
declare v_book numeric(18,2); v_uncleared numeric(18,2); v_bank numeric(18,2); v_difference numeric(18,2);
declare v_metrics jsonb; v_latest public.finance_bank_close_events%rowtype; v_period_end date;
begin
  v_base := app_finance_private.finance_bank_statement_report(p_statement_id);
  v_period_end := (v_base->'statement'->>'period_end')::date;
  select coalesce(jsonb_object_agg(g.statement_line_id::text,jsonb_build_object(
      'book_lines',g.book_lines,'matched_at',g.matched_at,'matched_by',g.matched_by)), '{}'::jsonb),
      count(*),count(*) filter(where g.n<2 or g.signed_total<>g.bank_amount or not g.valid)
    into v_groups,v_group_count,v_bad_group_count
    from (
      select a.statement_line_id,count(*) n,
        sum(case when bl.side='debit' then bl.amount else -bl.amount end) signed_total,
        max(sl.amount) bank_amount,max(a.matched_at) matched_at,max(p.name) matched_by,
        bool_and(bl.vault_id=s.vault_id
          and sign(case when bl.side='debit' then bl.amount else -bl.amount end)=sign(sl.amount)
          and abs(j.posted_at::date-sl.transaction_date)<=31
          and j.reversal_of is null
          and not exists(select 1 from public.finance_vault_journals r where r.reversal_of=j.id)) valid,
        jsonb_agg(jsonb_build_object('id',bl.id,'date',j.posted_at::date,
          'reference',j.evidence_reference,
          'amount',case when bl.side='debit' then bl.amount else -bl.amount end,
          'reversed',j.reversal_of is not null or exists(
            select 1 from public.finance_vault_journals r where r.reversal_of=j.id))
          order by a.allocation_order) book_lines
      from public.finance_bank_match_allocations a
      join public.finance_bank_statement_lines sl on sl.id=a.statement_line_id
      join public.finance_bank_statements s on s.id=sl.statement_id
      join public.finance_vault_lines bl on bl.id=a.vault_line_id
      join public.finance_vault_journals j on j.id=bl.journal_id
      join public.profiles p on p.id=a.matched_by
      where sl.statement_id=p_statement_id
      group by a.statement_line_id
    ) g;
  v_unresolved := (v_base->'metrics'->>'unresolved_count')::bigint - v_group_count;
  v_invalid := (v_base->'metrics'->>'invalid_match_count')::bigint + v_bad_group_count;
  select coalesce(jsonb_agg(case when v_groups ? (line->>'id') then
      line || jsonb_build_object('book_lines',v_groups->(line->>'id')->'book_lines',
        'matched_at',v_groups->(line->>'id')->'matched_at',
        'matched_by',v_groups->(line->>'id')->'matched_by')
      else line end order by ord), '[]'::jsonb) into v_lines
    from jsonb_array_elements(v_base->'lines') with ordinality x(line,ord);
  select coalesce(jsonb_agg(book_row order by ord), '[]'::jsonb) into v_uncleared_rows
    from jsonb_array_elements(v_base->'uncleared') with ordinality x(book_row,ord)
    where not exists(select 1 from public.finance_bank_match_allocations a
      join public.finance_bank_statement_lines sl on sl.id=a.statement_line_id
      join public.finance_bank_statements s on s.id=sl.statement_id
      where a.vault_line_id=(book_row->>'id')::uuid and s.period_end<=v_period_end);
  select coalesce(sum((book_row->>'amount')::numeric),0)::numeric(18,2) into v_uncleared
    from jsonb_array_elements(v_uncleared_rows) x(book_row);
  v_book := (v_base->'metrics'->>'book_closing')::numeric(18,2);
  v_bank := (v_base->'statement'->>'closing_balance')::numeric(18,2);
  v_difference := v_book-v_uncleared-v_bank;
  v_metrics := (v_base->'metrics') || jsonb_build_object(
    'unresolved_count',v_unresolved,'invalid_match_count',v_invalid,
    'uncleared_count',jsonb_array_length(v_uncleared_rows),'uncleared_net',v_uncleared,
    'adjusted_book',v_book-v_uncleared,'difference',v_difference);
  select * into v_latest from public.finance_bank_close_events
    where statement_id=p_statement_id order by event_seq desc limit 1;
  return v_base || jsonb_build_object(
    'metrics',v_metrics,'lines',v_lines,'uncleared',v_uncleared_rows,
    'snapshot_current',case when v_latest.action='closed' then
      v_latest.book_closing=v_book and v_latest.uncleared_net=v_uncleared
      and v_latest.bank_closing=v_bank and v_unresolved=0 and v_invalid=0
      and v_difference=0 and (v_metrics->>'source_exists')::boolean else null end);
end;
$$;
revoke all on function public.finance_bank_statement_report(uuid) from public,anon;
grant execute on function public.finance_bank_statement_report(uuid) to authenticated;

