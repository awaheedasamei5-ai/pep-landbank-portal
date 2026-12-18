-- Monthly budget actuals are derived from the expense posting, once per
-- source document. A vendor payment settles a payable; it is not new expense.
-- Results are scoped in the database to active budget reviewers.
create or replace function public.finance_budget_monthly_actuals()
returns table (
  budget_id uuid,
  month_number smallint,
  plan_amount numeric,
  staff_receipt_amount numeric,
  vendor_bill_amount numeric,
  staff_receipt_count bigint,
  vendor_bill_count bigint,
  unreconciled_staff_count bigint,
  unreconciled_vendor_count bigint
)
language sql stable security definer set search_path = '' as $$
  with scoped as (
    select b.id, b.department_id, b.fiscal_year, b.category
    from public.finance_budgets b
    where b.status = 'active'
      and (select auth.uid()) is not null
      and public.finance_can_review_request(b.department_id)
  ), months as (
    select s.id as budget_id, s.department_id, s.fiscal_year, s.category,
      gs.month_number::smallint as month_number, bm.amount as plan_amount
    from scoped s cross join pg_catalog.generate_series(1, 12) gs(month_number)
    left join public.finance_budget_months bm
      on bm.budget_id = s.id and bm.month_number = gs.month_number
  ), staff_rows as (
    select s.id as budget_id, pg_catalog.date_part('month', t.expense_date)::smallint as month_number,
      t.id, t.amount,
      coalesce(j.kind = 'request_retirement' and j.request_id = r.id
        and j.amount = t.amount and lines.line_count = 2
        and lines.expense_debits = 1 and lines.advance_credits = 1, false) as reconciled
    from scoped s
    join public.finance_requests r on r.department_id = s.department_id
      and r.status = 'approved'
      and pg_catalog.lower(pg_catalog.btrim(r.category)) = pg_catalog.lower(pg_catalog.btrim(s.category))
    join public.finance_request_advances a on a.request_id = r.id
    join public.finance_request_retirements t on t.advance_id = a.id
      and t.expense_date >= pg_catalog.make_date(s.fiscal_year, 1, 1)
      and t.expense_date < pg_catalog.make_date(s.fiscal_year + 1, 1, 1)
    left join public.finance_vault_journals j on j.id = t.journal_id
    left join lateral (
      select count(*) as line_count,
        count(*) filter (where l.contra_account = 'staff_request_expense'
          and l.side = 'debit' and l.amount = t.amount) as expense_debits,
        count(*) filter (where l.contra_account = 'staff_advances'
          and l.side = 'credit' and l.amount = t.amount) as advance_credits
      from public.finance_vault_lines l where l.journal_id = t.journal_id
    ) lines on true
  ), staff_months as (
    select r.budget_id, r.month_number, count(*)::bigint as receipt_count,
      count(*) filter (where not r.reconciled)::bigint as bad_count,
      sum(r.amount)::numeric as amount
    from staff_rows r group by r.budget_id, r.month_number
  ), vendor_rows as (
    select s.id as budget_id, pg_catalog.date_part('month', bill.invoice_date)::smallint as month_number,
      bill.id, bill.amount,
      coalesce(j.kind = 'vendor_obligation' and j.vendor_bill_id = bill.id
        and j.amount = bill.amount and lines.line_count = 2
        and lines.expense_debits = 1 and lines.payable_credits = 1, false) as reconciled
    from scoped s
    join public.finance_vendor_budget_classifications c on c.department_id = s.department_id
    join public.finance_vendor_bills bill on bill.id = c.bill_id
      and bill.status = 'approved'
      and bill.invoice_date >= pg_catalog.make_date(s.fiscal_year, 1, 1)
      and bill.invoice_date < pg_catalog.make_date(s.fiscal_year + 1, 1, 1)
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
  ), vendor_months as (
    select r.budget_id, r.month_number, count(*)::bigint as bill_count,
      count(*) filter (where not r.reconciled)::bigint as bad_count,
      sum(r.amount)::numeric as amount
    from vendor_rows r group by r.budget_id, r.month_number
  )
  select m.budget_id, m.month_number, m.plan_amount,
    case when coalesce(st.bad_count, 0) = 0 then coalesce(st.amount, 0) else null end,
    case when coalesce(v.bad_count, 0) = 0 then coalesce(v.amount, 0) else null end,
    coalesce(st.receipt_count, 0), coalesce(v.bill_count, 0),
    coalesce(st.bad_count, 0), coalesce(v.bad_count, 0)
  from months m
  left join staff_months st on st.budget_id = m.budget_id and st.month_number = m.month_number
  left join vendor_months v on v.budget_id = m.budget_id and v.month_number = m.month_number;
$$;
revoke all on function public.finance_budget_monthly_actuals() from public, anon;
grant execute on function public.finance_budget_monthly_actuals() to authenticated;

