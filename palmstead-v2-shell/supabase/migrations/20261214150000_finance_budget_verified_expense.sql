-- A reviewed receipt retires an advance into staff_request_expense. Aggregate
-- that posting by the expense date and the request's department/category.
-- Definer execution is needed for department heads, who may review the budget
-- but cannot read every requester's private receipt row. The explicit reviewer
-- guard below returns no aggregate for ordinary department members.
create or replace function public.finance_budget_verified_expense()
returns table (budget_id uuid, verified_expense numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select b.id, coalesce(sum(t.amount), 0)::numeric
  from public.finance_budgets b
  left join public.finance_requests r
    on r.department_id = b.department_id
   and r.status = 'approved'
   and pg_catalog.lower(pg_catalog.btrim(r.category)) = pg_catalog.lower(pg_catalog.btrim(b.category))
  left join public.finance_request_advances a on a.request_id = r.id
  left join public.finance_request_retirements t
    on t.advance_id = a.id
   and t.expense_date >= pg_catalog.make_date(b.fiscal_year, 1, 1)
   and t.expense_date < pg_catalog.make_date(b.fiscal_year + 1, 1, 1)
  where b.status = 'active'
    and (select auth.uid()) is not null
    and public.finance_can_review_request(b.department_id)
  group by b.id;
$$;

revoke all on function public.finance_budget_verified_expense() from public, anon;
grant execute on function public.finance_budget_verified_expense() to authenticated;

create index if not exists finance_request_retirements_budget_lookup_idx
  on public.finance_request_retirements (advance_id, expense_date) include (amount);

