-- Bank statement evidence is separate from the immutable vault book.
create table public.finance_bank_statements (
  id uuid primary key default gen_random_uuid(),
  vault_id uuid not null references public.finance_vaults(id),
  period_start date not null,
  period_end date not null,
  opening_balance numeric(18,2) not null,
  closing_balance numeric(18,2) not null,
  source_name text not null check (length(btrim(source_name)) between 3 and 180),
  source_sha256 text not null check (source_sha256 ~ '^[0-9a-f]{64}$'),
  imported_at timestamptz not null default now(),
  imported_by uuid not null references public.profiles(id),
  check (period_start <= period_end),
  unique (vault_id, source_sha256)
);

create table public.finance_bank_statement_lines (
  id uuid primary key default gen_random_uuid(),
  statement_id uuid not null references public.finance_bank_statements(id),
  row_number integer not null check (row_number > 0),
  transaction_date date not null,
  description text not null check (length(btrim(description)) between 2 and 500),
  reference text not null default '',
  amount numeric(18,2) not null check (amount <> 0),
  matched_vault_line_id uuid unique references public.finance_vault_lines(id),
  matched_at timestamptz,
  matched_by uuid references public.profiles(id),
  unique (statement_id, row_number),
  check ((matched_vault_line_id is null and matched_at is null and matched_by is null)
    or (matched_vault_line_id is not null and matched_at is not null and matched_by is not null))
);
create index finance_statement_vault_period_idx on public.finance_bank_statements(vault_id, period_end desc);
create index finance_statement_lines_statement_idx on public.finance_bank_statement_lines(statement_id, row_number);

alter table public.finance_bank_statements enable row level security;
alter table public.finance_bank_statement_lines enable row level security;
revoke all on public.finance_bank_statements, public.finance_bank_statement_lines from anon, authenticated;
grant select on public.finance_bank_statements, public.finance_bank_statement_lines to authenticated;
create policy finance_bank_statements_read on public.finance_bank_statements for select to authenticated
  using (public.finance_can_view_treasury());
create policy finance_bank_statement_lines_read on public.finance_bank_statement_lines for select to authenticated
  using (public.finance_can_view_treasury());

create or replace function app_finance_private.require_reconciler()
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid();
begin
  if v_actor is null or not exists (select 1 from public.profiles p where p.id=v_actor and p.active
    and (p.role='manager' or exists(select 1 from public.finance_role_assignments a
      where a.profile_id=v_actor and a.revoked_at is null
        and a.finance_role in ('finance_head','finance_operator')))) then
    raise exception 'Management or an assigned Finance reconciler is required.' using errcode='42501';
  end if;
  return v_actor;
end;
$$;
revoke all on function app_finance_private.require_reconciler() from public, anon, authenticated;

create or replace function public.finance_import_bank_statement(
  p_vault_id uuid, p_period_start date, p_period_end date,
  p_opening_balance numeric, p_closing_balance numeric,
  p_source_name text, p_source_sha256 text, p_lines jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app_finance_private.require_reconciler(); v_id uuid; v_row jsonb;
declare v_count integer := 0; v_total numeric(18,2) := 0; v_amount numeric(18,2); v_date date;
begin
  if p_vault_id is null or p_period_start is null or p_period_end is null or p_period_start > p_period_end
    or p_opening_balance is null or p_closing_balance is null
    or round(p_opening_balance,2) <> p_opening_balance or round(p_closing_balance,2) <> p_closing_balance
    or length(btrim(coalesce(p_source_name,''))) not between 3 and 180
    or coalesce(p_source_sha256,'') !~ '^[0-9a-f]{64}$'
    or jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'Statement details or CSV rows are invalid.' using errcode='22023';
  end if;
  if jsonb_array_length(p_lines) not between 1 and 500 then
    raise exception 'A statement needs 1 to 500 transaction rows.' using errcode='22023'; end if;
  perform 1 from public.finance_vaults where id=p_vault_id and kind='bank' and active;
  if not found then raise exception 'Choose an active bank vault.' using errcode='22023'; end if;
  -- Validate the entire upload before making any row visible.
  for v_row in select value from jsonb_array_elements(p_lines) loop
    v_count := v_count + 1;
    if jsonb_typeof(v_row) <> 'object' or (v_row->>'date') !~ '^\d{4}-\d{2}-\d{2}$'
      or (v_row->>'amount') !~ '^-?\d{1,15}\.\d{2}$'
      or length(btrim(coalesce(v_row->>'description',''))) not between 2 and 500
      or length(coalesce(v_row->>'reference','')) > 200 then
      raise exception 'Invalid statement row %.', v_count using errcode='22023'; end if;
    v_date := (v_row->>'date')::date; v_amount := (v_row->>'amount')::numeric(18,2);
    if v_date < p_period_start or v_date > p_period_end or v_amount = 0 then
      raise exception 'Statement row % is outside the period or has zero amount.', v_count using errcode='22023'; end if;
    v_total := v_total + v_amount;
  end loop;
  if p_opening_balance + v_total <> p_closing_balance then
    raise exception 'Opening balance plus statement movements must equal closing balance.' using errcode='22023';
  end if;
  insert into public.finance_bank_statements(vault_id,period_start,period_end,opening_balance,closing_balance,source_name,source_sha256,imported_by)
  values(p_vault_id,p_period_start,p_period_end,p_opening_balance,p_closing_balance,btrim(p_source_name),p_source_sha256,v_actor)
  returning id into v_id;
  insert into public.finance_bank_statement_lines(statement_id,row_number,transaction_date,description,reference,amount)
  select v_id,ordinality,(value->>'date')::date,btrim(value->>'description'),coalesce(btrim(value->>'reference'),''),(value->>'amount')::numeric(18,2)
  from jsonb_array_elements(p_lines) with ordinality;
  return v_id;
end;
$$;
revoke all on function public.finance_import_bank_statement(uuid,date,date,numeric,numeric,text,text,jsonb) from public, anon;
grant execute on function public.finance_import_bank_statement(uuid,date,date,numeric,numeric,text,text,jsonb) to authenticated;

create or replace function public.finance_match_bank_statement_line(p_statement_line_id uuid,p_vault_line_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app_finance_private.require_reconciler(); v_line public.finance_bank_statement_lines%rowtype;
declare v_vault_id uuid; v_amount numeric(18,2); v_journal_date date;
begin
  select * into v_line from public.finance_bank_statement_lines where id=p_statement_line_id for update;
  if v_line.id is null or v_line.matched_vault_line_id is not null then
    raise exception 'Choose an unmatched statement line.' using errcode='22023'; end if;
  select s.vault_id into v_vault_id from public.finance_bank_statements s where s.id=v_line.statement_id;
  select l.vault_id,case when l.side='debit' then l.amount else -l.amount end,j.posted_at::date
    into strict v_vault_id,v_amount,v_journal_date
    from public.finance_vault_lines l join public.finance_vault_journals j on j.id=l.journal_id
    where l.id=p_vault_line_id and l.vault_id=v_vault_id;
  if v_amount <> v_line.amount or abs(v_journal_date-v_line.transaction_date) > 31 then
    raise exception 'Vault, signed amount or date does not match.' using errcode='22023'; end if;
  if exists(select 1 from public.finance_bank_statement_lines where matched_vault_line_id=p_vault_line_id) then
    raise exception 'This book entry is already matched.' using errcode='23505'; end if;
  update public.finance_bank_statement_lines set matched_vault_line_id=p_vault_line_id,matched_at=now(),matched_by=v_actor
    where id=p_statement_line_id;
end;
$$;
revoke all on function public.finance_match_bank_statement_line(uuid,uuid) from public, anon;
grant execute on function public.finance_match_bank_statement_line(uuid,uuid) to authenticated;

