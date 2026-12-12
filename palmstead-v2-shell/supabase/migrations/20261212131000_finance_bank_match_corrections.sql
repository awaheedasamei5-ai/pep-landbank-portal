-- Every change to a statement match is retained independently of its current state.
create table public.finance_bank_match_events (
  id uuid primary key default gen_random_uuid(),
  statement_line_id uuid not null references public.finance_bank_statement_lines(id),
  vault_line_id uuid not null references public.finance_vault_lines(id),
  action text not null check (action in ('matched', 'unmatched')),
  reason text,
  acted_by uuid not null references public.profiles(id),
  acted_at timestamptz not null default now(),
  check ((action = 'matched' and reason is null)
    or (action = 'unmatched' and length(btrim(coalesce(reason, ''))) between 12 and 500))
);
create index finance_bank_match_events_line_idx
  on public.finance_bank_match_events(statement_line_id, acted_at desc, id desc);

insert into public.finance_bank_match_events(statement_line_id, vault_line_id, action, acted_by, acted_at)
select id, matched_vault_line_id, 'matched', matched_by, matched_at
from public.finance_bank_statement_lines where matched_vault_line_id is not null;

alter table public.finance_bank_match_events enable row level security;
revoke all on public.finance_bank_match_events from anon, authenticated;
grant select on public.finance_bank_match_events to authenticated;
create policy finance_bank_match_events_read on public.finance_bank_match_events
  for select to authenticated using (public.finance_can_view_treasury());

create or replace function app_finance_private.reject_bank_match_event_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Bank match history is immutable.' using errcode = '42501';
end;
$$;
create trigger finance_bank_match_events_immutable
  before update or delete on public.finance_bank_match_events for each row
  execute function app_finance_private.reject_bank_match_event_change();
revoke all on function app_finance_private.reject_bank_match_event_change() from public, anon, authenticated;

create or replace function public.finance_match_bank_statement_line(p_statement_line_id uuid,p_vault_line_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app_finance_private.require_reconciler();
declare v_line public.finance_bank_statement_lines%rowtype;
declare v_vault_id uuid; v_book_vault uuid; v_amount numeric(18,2); v_journal_date date;
declare v_journal_id uuid;
begin
  select * into v_line from public.finance_bank_statement_lines where id=p_statement_line_id for update;
  if v_line.id is null or v_line.matched_vault_line_id is not null then
    raise exception 'Choose an unmatched statement line.' using errcode='22023'; end if;
  select s.vault_id into v_vault_id from public.finance_bank_statements s where s.id=v_line.statement_id;
  select l.vault_id,case when l.side='debit' then l.amount else -l.amount end,
      j.posted_at::date,j.id
    into v_book_vault,v_amount,v_journal_date,v_journal_id
    from public.finance_vault_lines l join public.finance_vault_journals j on j.id=l.journal_id
    where l.id=p_vault_line_id;
  if v_book_vault is null or v_book_vault <> v_vault_id
    or v_amount <> v_line.amount or abs(v_journal_date-v_line.transaction_date) > 31 then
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
revoke all on function public.finance_match_bank_statement_line(uuid,uuid) from public, anon;
grant execute on function public.finance_match_bank_statement_line(uuid,uuid) to authenticated;

create or replace function public.finance_unmatch_bank_statement_line(p_statement_line_id uuid,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app_finance_private.require_reconciler();
declare v_line public.finance_bank_statement_lines%rowtype; v_reason text := btrim(coalesce(p_reason,''));
begin
  if not exists(select 1 from public.profiles p where p.id=v_actor and p.active and p.role='manager')
    and not exists(select 1 from public.finance_role_assignments a where a.profile_id=v_actor
      and a.finance_role='finance_head' and a.revoked_at is null) then
    raise exception 'Management or Finance Head must approve a match correction.' using errcode='42501'; end if;
  if length(v_reason) not between 12 and 500 then
    raise exception 'Explain the correction in 12 to 500 characters.' using errcode='22023'; end if;
  select * into v_line from public.finance_bank_statement_lines where id=p_statement_line_id for update;
  if v_line.id is null or v_line.matched_vault_line_id is null then
    raise exception 'This statement line has no active match to correct.' using errcode='22023'; end if;
  update public.finance_bank_statement_lines set matched_vault_line_id=null,matched_at=null,matched_by=null
    where id=p_statement_line_id;
  insert into public.finance_bank_match_events(statement_line_id,vault_line_id,action,reason,acted_by)
    values(p_statement_line_id,v_line.matched_vault_line_id,'unmatched',v_reason,v_actor);
end;
$$;
revoke all on function public.finance_unmatch_bank_statement_line(uuid,text) from public, anon;
grant execute on function public.finance_unmatch_bank_statement_line(uuid,text) to authenticated;

create or replace function public.finance_bank_match_candidates(p_statement_line_id uuid)
returns table(id uuid,posted_at timestamptz,evidence_reference text)
language plpgsql stable security definer set search_path = '' as $$
declare v_statement_line public.finance_bank_statement_lines%rowtype; v_vault_id uuid;
begin
  if not public.finance_can_view_treasury() then
    raise exception 'Finance access required.' using errcode='42501'; end if;
  select * into v_statement_line from public.finance_bank_statement_lines
    where finance_bank_statement_lines.id=p_statement_line_id;
  if v_statement_line.id is null or v_statement_line.matched_vault_line_id is not null then return; end if;
  select vault_id into v_vault_id from public.finance_bank_statements
    where finance_bank_statements.id=v_statement_line.statement_id;
  return query select l.id,j.posted_at,j.evidence_reference
    from public.finance_vault_lines l join public.finance_vault_journals j on j.id=l.journal_id
    where l.vault_id=v_vault_id
      and (case when l.side='debit' then l.amount else -l.amount end)=v_statement_line.amount
      and abs(j.posted_at::date-v_statement_line.transaction_date)<=31
      and j.reversal_of is null
      and not exists(select 1 from public.finance_vault_journals r where r.reversal_of=j.id)
      and not exists(select 1 from public.finance_bank_statement_lines other where other.matched_vault_line_id=l.id)
    order by abs(j.posted_at::date-v_statement_line.transaction_date),j.posted_at desc limit 100;
end;
$$;
revoke all on function public.finance_bank_match_candidates(uuid) from public, anon;
grant execute on function public.finance_bank_match_candidates(uuid) to authenticated;

