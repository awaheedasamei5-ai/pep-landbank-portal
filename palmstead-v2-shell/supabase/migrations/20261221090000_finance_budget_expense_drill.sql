-- Source lines behind the reconciled monthly budget actuals. A caller may only
-- read an active budget that the same budget-report permission permits.
create or replace function public.finance_budget_expense_drill(
  p_budget_id uuid,
  p_from_month integer,
  p_to_month integer,
  p_source_kind text default 'all'
)
returns table (
  source_kind text,
  source_id uuid,
  expense_date date,
  source_label text,
  source_reference text,
  amount numeric,
  reconciled boolean
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_budget_id is null or p_from_month is null or p_to_month is null
    or p_from_month not between 1 and 12 or p_to_month not between 1 and 12
    or p_from_month > p_to_month or p_source_kind not in ('all', 'staff', 'vendor') then
    raise exception 'Invalid budget detail filter';
  end if;

  if (select auth.uid()) is null or not exists (
    select 1 from public.finance_budgets b
    where b.id = p_budget_id and b.status = 'active'
      and public.finance_can_review_request(b.department_id)
  ) then
    raise exception 'Budget detail is unavailable';
  end if;

  return query
  with scoped as (
    select b.id, b.department_id, b.fiscal_year, b.category
    from public.finance_budgets b where b.id = p_budget_id and b.status = 'active'
  ), staff_rows as (
    select 'staff'::text as row_kind, t.id as row_id, t.expense_date as row_date,
      coalesce(nullif(pg_catalog.btrim(t.merchant), ''), r.purpose) as row_label,
      nullif(pg_catalog.btrim(t.receipt_reference), '') as row_reference,
      t.amount as row_amount,
      coalesce(j.kind = 'request_retirement' and j.request_id = r.id
        and j.amount = t.amount and lines.line_count = 2
        and lines.expense_debits = 1 and lines.advance_credits = 1, false) as row_reconciled
    from scoped s
    join public.finance_requests r on r.department_id = s.department_id
      and r.status = 'approved'
      and pg_catalog.lower(pg_catalog.btrim(r.category)) = pg_catalog.lower(pg_catalog.btrim(s.category))
    join public.finance_request_advances a on a.request_id = r.id
    join public.finance_request_retirements t on t.advance_id = a.id
      and t.expense_date >= pg_catalog.make_date(s.fiscal_year, p_from_month, 1)
      and t.expense_date < (pg_catalog.make_date(s.fiscal_year, p_to_month, 1) + interval '1 month')
    left join public.finance_vault_journals j on j.id = t.journal_id
    left join lateral (
      select count(*) as line_count,
        count(*) filter (where l.contra_account = 'staff_request_expense'
          and l.side = 'debit' and l.amount = t.amount) as expense_debits,
        count(*) filter (where l.contra_account = 'staff_advances'
          and l.side = 'credit' and l.amount = t.amount) as advance_credits
      from public.finance_vault_lines l where l.journal_id = t.journal_id
    ) lines on true
  ), vendor_rows as (
    select 'vendor'::text as row_kind, bill.id as row_id, bill.invoice_date as row_date,
      bill.vendor_name_snapshot as row_label, bill.invoice_number as row_reference,
      bill.amount as row_amount,
      coalesce(j.kind = 'vendor_obligation' and j.vendor_bill_id = bill.id
        and j.amount = bill.amount and lines.line_count = 2
        and lines.expense_debits = 1 and lines.payable_credits = 1, false) as row_reconciled
    from scoped s
    join public.finance_vendor_budget_classifications c on c.department_id = s.department_id
    join public.finance_vendor_bills bill on bill.id = c.bill_id
      and bill.status = 'approved'
      and bill.invoice_date >= pg_catalog.make_date(s.fiscal_year, p_from_month, 1)
      and bill.invoice_date < (pg_catalog.make_date(s.fiscal_year, p_to_month, 1) + interval '1 month')
      and pg_catalog.lower(pg_catalog.btrim(bill.category)) = pg_catalog.lower(pg_catalog.btrim(s.category))
    left join public.finance_vault_journals j on j.id = c.obligation_journal_id
    left join lateral (
      select count(*) as line_count,
        count(*) filter (where l.contra_account = 'vendor_expense'
          and l.side = 'debit' and l.amount = bill.amount) as expense_debits,
        count(*) filter (where l.contra_account = 'accounts_payable'
          and l.side = 'credit' and l.amount = bill.amount) as payable_credits
      from public.finance_vault_lines l where l.journal_id = c.obligation_journal_id
    ) lines on true
  )
  select rows.row_kind, rows.row_id, rows.row_date, rows.row_label,
    rows.row_reference, rows.row_amount, rows.row_reconciled
  from (
    select * from staff_rows where p_source_kind in ('all', 'staff')
    union all
    select * from vendor_rows where p_source_kind in ('all', 'vendor')
  ) rows
  order by rows.row_date desc, rows.row_kind, rows.row_id;
end;
$$;
revoke all on function public.finance_budget_expense_drill(uuid, integer, integer, text) from public, anon;
grant execute on function public.finance_budget_expense_drill(uuid, integer, integer, text) to authenticated;

