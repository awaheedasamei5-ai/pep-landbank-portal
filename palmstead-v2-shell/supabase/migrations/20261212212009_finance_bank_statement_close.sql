-- A close is an audit decision, not a cash posting. Reopening keeps the old decision.
create table public.finance_bank_close_events (
  event_seq bigint generated always as identity primary key,
  statement_id uuid not null references public.finance_bank_statements(id),
  action text not null check (action in ('closed','reopened')),
  actor_id uuid not null references public.profiles(id),
  acted_at timestamptz not null default clock_timestamp(),
  reason text,
  bank_closing numeric(18,2),
  book_closing numeric(18,2),
  uncleared_net numeric(18,2),
  difference numeric(18,2),
  check ((action='closed' and bank_closing is not null and book_closing is not null
      and uncleared_net is not null and difference=0
      and (reason is null or length(btrim(reason)) between 15 and 500))
    or (action='reopened' and bank_closing is null and book_closing is null
      and uncleared_net is null and difference is null
      and length(btrim(coalesce(reason,''))) between 15 and 500))
);
create index finance_bank_close_events_statement_idx
  on public.finance_bank_close_events(statement_id,event_seq desc);
alter table public.finance_bank_close_events enable row level security;
revoke all on public.finance_bank_close_events from anon, authenticated;
grant select on public.finance_bank_close_events to authenticated;
create policy finance_bank_close_events_read on public.finance_bank_close_events
  for select to authenticated using (public.finance_can_view_treasury());
create trigger finance_bank_close_events_immutable before update or delete
  on public.finance_bank_close_events for each row
  execute function app_finance_private.reject_bank_match_event_change();

-- One guarded read gives the UI/PDF all rows without a browser pagination cap.
create or replace function public.finance_bank_statement_report(p_statement_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_s public.finance_bank_statements%rowtype; v_v public.finance_vaults%rowtype;
declare v_rows bigint; v_unresolved bigint; v_invalid bigint; v_uncleared_count bigint;
declare v_bank_movement numeric(18,2); v_book numeric(18,2); v_uncleared numeric(18,2);
declare v_source_exists boolean; v_latest public.finance_bank_close_events%rowtype;
declare v_lines jsonb; v_book_lines jsonb; v_match_events jsonb; v_close_events jsonb;
begin
  if not public.finance_can_view_treasury() then
    raise exception 'Finance access required.' using errcode='42501'; end if;
  select * into v_s from public.finance_bank_statements where id=p_statement_id;
  if v_s.id is null then raise exception 'Statement not found.' using errcode='22023'; end if;
  select * into v_v from public.finance_vaults where id=v_s.vault_id;
  select count(*),count(*) filter(where l.matched_vault_line_id is null),
    count(*) filter(where l.matched_vault_line_id is not null
      and (j.id is null or bl.vault_id<>v_s.vault_id
        or (case when bl.side='debit' then bl.amount else -bl.amount end)<>l.amount
        or j.reversal_of is not null
        or exists(select 1 from public.finance_vault_journals r where r.reversal_of=j.id))),
    coalesce(sum(l.amount),0)::numeric(18,2)
    into v_rows,v_unresolved,v_invalid,v_bank_movement
    from public.finance_bank_statement_lines l
    left join public.finance_vault_lines bl on bl.id=l.matched_vault_line_id
    left join public.finance_vault_journals j on j.id=bl.journal_id
    where l.statement_id=v_s.id;
  select coalesce(sum(case when bl.side='debit' then bl.amount else -bl.amount end),0)::numeric(18,2)
    into v_book from public.finance_vault_lines bl
    join public.finance_vault_journals j on j.id=bl.journal_id
    where bl.vault_id=v_s.vault_id and j.posted_at::date<=v_s.period_end;
  select count(*),coalesce(sum(case when bl.side='debit' then bl.amount else -bl.amount end),0)::numeric(18,2)
    into v_uncleared_count,v_uncleared
    from public.finance_vault_lines bl join public.finance_vault_journals j on j.id=bl.journal_id
    where bl.vault_id=v_s.vault_id and j.posted_at::date<=v_s.period_end
      and not exists(select 1 from public.finance_bank_statement_lines sl
        join public.finance_bank_statements ss on ss.id=sl.statement_id
        where sl.matched_vault_line_id=bl.id and ss.period_end<=v_s.period_end);
  v_source_exists := v_s.source_object_path is not null and exists(
    select 1 from storage.objects o where o.bucket_id='finance-bank-statements'
      and o.name=v_s.source_object_path);
  select * into v_latest from public.finance_bank_close_events
    where statement_id=v_s.id order by event_seq desc limit 1;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id',l.id,'row_number',l.row_number,'date',l.transaction_date,'description',l.description,
      'reference',l.reference,'amount',l.amount,'matched_at',l.matched_at,
      'matched_by',mp.name,'book_line_id',bl.id,'book_reference',j.evidence_reference,
      'book_date',j.posted_at::date,'reversed',coalesce(j.reversal_of is not null
        or exists(select 1 from public.finance_vault_journals r where r.reversal_of=j.id),false))
      order by l.row_number),'[]'::jsonb) into v_lines
    from public.finance_bank_statement_lines l
    left join public.finance_vault_lines bl on bl.id=l.matched_vault_line_id
    left join public.finance_vault_journals j on j.id=bl.journal_id
    left join public.profiles mp on mp.id=l.matched_by where l.statement_id=v_s.id;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id',bl.id,'date',j.posted_at::date,'reference',j.evidence_reference,
      'kind',j.kind,'amount',case when bl.side='debit' then bl.amount else -bl.amount end)
      order by j.posted_at,bl.id),'[]'::jsonb) into v_book_lines
    from public.finance_vault_lines bl join public.finance_vault_journals j on j.id=bl.journal_id
    where bl.vault_id=v_s.vault_id and j.posted_at::date<=v_s.period_end
      and not exists(select 1 from public.finance_bank_statement_lines sl
        join public.finance_bank_statements ss on ss.id=sl.statement_id
        where sl.matched_vault_line_id=bl.id and ss.period_end<=v_s.period_end);
  select coalesce(jsonb_agg(jsonb_build_object(
      'row_number',l.row_number,'action',e.action,'actor',p.name,'at',e.acted_at,
      'reason',e.reason,'book_reference',j.evidence_reference,'book_line_id',e.vault_line_id)
      order by e.acted_at,e.id),'[]'::jsonb) into v_match_events
    from public.finance_bank_match_events e
    join public.finance_bank_statement_lines l on l.id=e.statement_line_id
    join public.profiles p on p.id=e.acted_by
    join public.finance_vault_lines bl on bl.id=e.vault_line_id
    join public.finance_vault_journals j on j.id=bl.journal_id
    where l.statement_id=v_s.id;
  select coalesce(jsonb_agg(jsonb_build_object(
      'action',e.action,'actor',p.name,'at',e.acted_at,'reason',e.reason,
      'bank_closing',e.bank_closing,'book_closing',e.book_closing,
      'uncleared_net',e.uncleared_net,'difference',e.difference)
      order by e.event_seq),'[]'::jsonb) into v_close_events
    from public.finance_bank_close_events e join public.profiles p on p.id=e.actor_id
    where e.statement_id=v_s.id;
  return jsonb_build_object(
    'statement',jsonb_build_object('id',v_s.id,'period_start',v_s.period_start,
      'period_end',v_s.period_end,'opening_balance',v_s.opening_balance,
      'closing_balance',v_s.closing_balance,'source_name',v_s.source_name,
      'source_sha256',v_s.source_sha256,'imported_at',v_s.imported_at,
      'imported_by',v_s.imported_by,
      'importer',(select p.name from public.profiles p where p.id=v_s.imported_by)),
    'vault',jsonb_build_object('id',v_v.id,'code',v_v.code,'name',v_v.name,
      'currency',v_v.currency,'account_last4',v_v.account_last4),
    'metrics',jsonb_build_object('row_count',v_rows,'unresolved_count',v_unresolved,
      'invalid_match_count',v_invalid,'statement_movement',v_bank_movement,
      'book_closing',v_book,'uncleared_count',v_uncleared_count,'uncleared_net',v_uncleared,
      'adjusted_book',v_book-v_uncleared,'difference',v_book-v_uncleared-v_s.closing_balance,
      'source_exists',v_source_exists,'arithmetic_valid',v_s.opening_balance+v_bank_movement=v_s.closing_balance),
    'closed',coalesce(v_latest.action='closed',false),
    'snapshot_current',case when v_latest.action='closed' then
      v_latest.book_closing=v_book and v_latest.uncleared_net=v_uncleared
      and v_latest.bank_closing=v_s.closing_balance and v_unresolved=0 and v_invalid=0
      and v_source_exists else null end,
    'lines',v_lines,'uncleared',v_book_lines,'match_events',v_match_events,
    'close_events',v_close_events);
end;
$$;
revoke all on function public.finance_bank_statement_report(uuid) from public,anon;
grant execute on function public.finance_bank_statement_report(uuid) to authenticated;

create or replace function public.finance_close_bank_statement(p_statement_id uuid,p_override_reason text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_s public.finance_bank_statements%rowtype;
declare v_report jsonb; v_metrics jsonb; v_reason text := nullif(btrim(coalesce(p_override_reason,'')),'');
declare v_last_action text; v_id bigint;
begin
  if v_actor is null or not exists(select 1 from public.profiles p where p.id=v_actor and p.active
    and (p.role='manager' or exists(select 1 from public.finance_role_assignments a
      where a.profile_id=v_actor and a.finance_role='finance_head' and a.revoked_at is null))) then
    raise exception 'Management or Finance Head must sign off.' using errcode='42501'; end if;
  select * into v_s from public.finance_bank_statements where id=p_statement_id for update;
  if v_s.id is null then raise exception 'Statement not found.' using errcode='22023'; end if;
  select action into v_last_action from public.finance_bank_close_events
    where statement_id=v_s.id order by event_seq desc limit 1;
  if v_last_action='closed' then raise exception 'Statement is already closed.' using errcode='22023'; end if;
  if v_s.period_end>=current_date then
    raise exception 'Wait until the statement period has ended before sign-off.' using errcode='22023'; end if;
  if exists(select 1 from public.finance_bank_statements other
    where other.vault_id=v_s.vault_id and other.id<>v_s.id
      and other.period_start<=v_s.period_end and other.period_end>=v_s.period_start
      and (select e.action from public.finance_bank_close_events e
        where e.statement_id=other.id order by e.event_seq desc limit 1)='closed') then
    raise exception 'Another closed statement overlaps this bank period.' using errcode='22023'; end if;
  if v_actor=v_s.imported_by then
    if not exists(select 1 from public.profiles p where p.id=v_actor and p.role='manager')
      or length(coalesce(v_reason,'')) not between 15 and 500 then
      raise exception 'Self-review requires an explicit Management override reason.' using errcode='42501'; end if;
  elsif v_reason is not null and length(v_reason) not between 15 and 500 then
    raise exception 'Review notes must be 15 to 500 characters.' using errcode='22023'; end if;
  v_report := public.finance_bank_statement_report(v_s.id);
  v_metrics := v_report->'metrics';
  if (v_metrics->>'source_exists')::boolean is not true
    or (v_metrics->>'arithmetic_valid')::boolean is not true
    or (v_metrics->>'row_count')::bigint=0
    or (v_metrics->>'unresolved_count')::bigint<>0
    or (v_metrics->>'invalid_match_count')::bigint<>0
    or (v_metrics->>'difference')::numeric<>0 then
    raise exception 'Resolve source, matches, reversals and bank/book difference before sign-off.' using errcode='22023'; end if;
  insert into public.finance_bank_close_events(statement_id,action,actor_id,reason,
    bank_closing,book_closing,uncleared_net,difference)
  values(v_s.id,'closed',v_actor,v_reason,v_s.closing_balance,
    (v_metrics->>'book_closing')::numeric,(v_metrics->>'uncleared_net')::numeric,
    (v_metrics->>'difference')::numeric) returning event_seq into v_id;
  return v_id;
end;
$$;
revoke all on function public.finance_close_bank_statement(uuid,text) from public,anon;
grant execute on function public.finance_close_bank_statement(uuid,text) to authenticated;

create or replace function public.finance_reopen_bank_statement(p_statement_id uuid,p_reason text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_s public.finance_bank_statements%rowtype;
declare v_reason text := btrim(coalesce(p_reason,'')); v_last_action text; v_id bigint;
begin
  if v_actor is null or not exists(select 1 from public.profiles p
    where p.id=v_actor and p.active and p.role='manager') then
    raise exception 'Management is required to reopen a statement.' using errcode='42501'; end if;
  if length(v_reason) not between 15 and 500 then
    raise exception 'Explain reopening in 15 to 500 characters.' using errcode='22023'; end if;
  select * into v_s from public.finance_bank_statements where id=p_statement_id for update;
  if v_s.id is null then raise exception 'Statement not found.' using errcode='22023'; end if;
  select action into v_last_action from public.finance_bank_close_events
    where statement_id=v_s.id order by event_seq desc limit 1;
  if v_last_action is distinct from 'closed' then
    raise exception 'Only a closed statement can be reopened.' using errcode='22023'; end if;
  if exists(select 1 from public.finance_bank_statements later
    where later.vault_id=v_s.vault_id and later.id<>v_s.id and later.period_end>v_s.period_end
      and (select e.action from public.finance_bank_close_events e
        where e.statement_id=later.id order by e.event_seq desc limit 1)='closed') then
    raise exception 'Reopen later closed bank periods first.' using errcode='22023'; end if;
  insert into public.finance_bank_close_events(statement_id,action,actor_id,reason)
    values(v_s.id,'reopened',v_actor,v_reason) returning event_seq into v_id;
  return v_id;
end;
$$;
revoke all on function public.finance_reopen_bank_statement(uuid,text) from public,anon;
grant execute on function public.finance_reopen_bank_statement(uuid,text) to authenticated;

-- Match and correction serialize with close by locking the parent statement first.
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
  if v_line.matched_vault_line_id is not null then
    raise exception 'Choose an unmatched statement line.' using errcode='22023'; end if;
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
  if exists(select 1 from public.finance_bank_statement_lines where matched_vault_line_id=p_vault_line_id) then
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
  if v_line.matched_vault_line_id is null then
    raise exception 'This statement line has no active match to correct.' using errcode='22023'; end if;
  update public.finance_bank_statement_lines set matched_vault_line_id=null,matched_at=null,matched_by=null
    where id=p_statement_line_id;
  insert into public.finance_bank_match_events(statement_line_id,vault_line_id,action,reason,acted_by)
    values(p_statement_line_id,v_line.matched_vault_line_id,'unmatched',v_reason,v_actor);
end;
$$;
revoke all on function public.finance_unmatch_bank_statement_line(uuid,text) from public,anon;
grant execute on function public.finance_unmatch_bank_statement_line(uuid,text) to authenticated;

