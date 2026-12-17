-- A receipt is budget expense only when its immutable retirement and both
-- accounting lines agree. A mismatched source makes that budget's expense
-- unavailable rather than silently lowering the reported spend.
create or replace function public.finance_budget_receipt_integrity()
returns table (
  budget_id uuid,
  receipt_count bigint,
  unreconciled_count bigint,
  receipt_amount numeric
)
language sql stable security definer set search_path = '' as $$
  with scoped_budgets as (
    select b.id, b.department_id, b.category, b.fiscal_year
    from public.finance_budgets b
    where b.status = 'active'
      and (select auth.uid()) is not null
      and public.finance_can_review_request(b.department_id)
  ), receipt_rows as (
    select b.id as budget_id, t.id as receipt_id, t.amount,
      coalesce(
        j.kind = 'request_retirement'
        and j.request_id = r.id
        and j.amount = t.amount
        and lines.line_count = 2
        and lines.expense_debits = 1
        and lines.advance_credits = 1,
        false
      ) as posted_correctly
    from scoped_budgets b
    left join public.finance_requests r
      on r.department_id = b.department_id
      and r.status = 'approved'
      and pg_catalog.lower(pg_catalog.btrim(r.category)) = pg_catalog.lower(pg_catalog.btrim(b.category))
    left join public.finance_request_advances a on a.request_id = r.id
    left join public.finance_request_retirements t
      on t.advance_id = a.id
      and t.expense_date >= pg_catalog.make_date(b.fiscal_year, 1, 1)
      and t.expense_date < pg_catalog.make_date(b.fiscal_year + 1, 1, 1)
    left join public.finance_vault_journals j on j.id = t.journal_id
    left join lateral (
      select count(*) as line_count,
        count(*) filter (where l.contra_account = 'staff_request_expense'
          and l.side = 'debit' and l.amount = t.amount) as expense_debits,
        count(*) filter (where l.contra_account = 'staff_advances'
          and l.side = 'credit' and l.amount = t.amount) as advance_credits
      from public.finance_vault_lines l where l.journal_id = t.journal_id
    ) lines on true
  )
  select rr.budget_id,
    count(rr.receipt_id)::bigint,
    count(rr.receipt_id) filter (where not rr.posted_correctly)::bigint,
    coalesce(sum(rr.amount), 0)::numeric
  from receipt_rows rr
  group by rr.budget_id;
$$;
revoke all on function public.finance_budget_receipt_integrity() from public, anon;
grant execute on function public.finance_budget_receipt_integrity() to authenticated;

create or replace function public.finance_budget_verified_expense()
returns table (budget_id uuid, verified_expense numeric)
language sql stable security definer set search_path = '' as $$
  select i.budget_id, i.receipt_amount
  from public.finance_budget_receipt_integrity() i
  where i.unreconciled_count = 0;
$$;
revoke all on function public.finance_budget_verified_expense() from public, anon;
grant execute on function public.finance_budget_verified_expense() to authenticated;

