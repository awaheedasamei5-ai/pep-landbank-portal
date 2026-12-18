-- A vendor bill is recognized as expense when approved, not when its payable
-- is settled. The Finance Head classifies that posted expense to a department
-- separately; unclassified bills remain outside department budget actuals.
create table public.finance_vendor_budget_classifications (
  bill_id uuid primary key references public.finance_vendor_bills(id),
  department_id uuid not null references public.finance_departments(id),
  obligation_journal_id uuid not null unique references public.finance_vault_journals(id),
  classified_at timestamptz not null default now(),
  classified_by uuid not null references public.profiles(id),
  note text not null check (length(btrim(note)) between 8 and 500)
);
create index finance_vendor_budget_classifications_department_idx
  on public.finance_vendor_budget_classifications(department_id, classified_at);

alter table public.finance_vendor_budget_classifications enable row level security;
revoke all on public.finance_vendor_budget_classifications from public, anon, authenticated;
grant select on public.finance_vendor_budget_classifications to authenticated;
create policy finance_vendor_budget_classifications_read
  on public.finance_vendor_budget_classifications for select to authenticated
  using (public.finance_can_view_treasury());

create trigger finance_vendor_budget_classifications_immutable
  before update or delete on public.finance_vendor_budget_classifications
  for each row execute function app_finance_private.block_vendor_payment_mutation();

create or replace function public.finance_classify_vendor_bill(
  p_bill_id uuid, p_department_id uuid, p_note text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := app_finance_private.require_finance_head();
  v_bill public.finance_vendor_bills%rowtype;
  v_journal public.finance_vault_journals%rowtype;
  v_lines record;
begin
  if p_bill_id is null or p_department_id is null
    or length(pg_catalog.btrim(coalesce(p_note, ''))) not between 8 and 500 then
    raise exception 'Choose an approved bill and active department, then explain its classification.' using errcode = '22023';
  end if;
  select * into v_bill from public.finance_vendor_bills where id = p_bill_id for update;
  if not found or v_bill.status <> 'approved' then
    raise exception 'Only approved vendor bills can be classified.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.finance_departments d
    where d.id = p_department_id and d.active) then
    raise exception 'Choose an active department.' using errcode = '22023';
  end if;
  if exists (select 1 from public.finance_vendor_budget_classifications c
    where c.bill_id = p_bill_id) then
    raise exception 'This bill is already classified. Request a controlled correction.' using errcode = '23505';
  end if;
  select * into v_journal from public.finance_vault_journals j
    where j.vendor_bill_id = p_bill_id and j.kind = 'vendor_obligation';
  if not found or v_journal.amount <> v_bill.amount then
    raise exception 'Bill and expense journal do not reconcile.' using errcode = '23514';
  end if;
  select count(*) as line_count,
    count(*) filter (where l.contra_account = 'vendor_expense'
      and l.side = 'debit' and l.amount = v_bill.amount) as expense_debits,
    count(*) filter (where l.contra_account = 'accounts_payable'
      and l.side = 'credit' and l.amount = v_bill.amount) as payable_credits
    into v_lines
    from public.finance_vault_lines l where l.journal_id = v_journal.id;
  if v_lines.line_count <> 2 or v_lines.expense_debits <> 1 or v_lines.payable_credits <> 1 then
    raise exception 'Bill expense posting is incomplete.' using errcode = '23514';
  end if;
  insert into public.finance_vendor_budget_classifications
    (bill_id, department_id, obligation_journal_id, classified_by, note)
  values (p_bill_id, p_department_id, v_journal.id, v_actor, pg_catalog.btrim(p_note));
end;
$$;
revoke all on function public.finance_classify_vendor_bill(uuid, uuid, text) from public, anon;
grant execute on function public.finance_classify_vendor_bill(uuid, uuid, text) to authenticated;

