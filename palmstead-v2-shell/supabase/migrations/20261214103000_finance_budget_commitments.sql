-- Aggregate approved request commitments in PostgreSQL so the budget screen
-- never silently stops at the Data API's per-request row limit. SECURITY
-- INVOKER preserves the existing request and budget RLS policies.
create or replace function public.finance_budget_commitments()
returns table (budget_id uuid, committed numeric)
language sql
stable
security invoker
set search_path = ''
as $$
  select b.id, coalesce(sum(r.amount), 0)::numeric
  from public.finance_budgets b
  left join public.finance_requests r
    on r.department_id = b.department_id
   and r.status = 'approved'
   and r.needed_by >= pg_catalog.make_date(b.fiscal_year, 1, 1)
   and r.needed_by < pg_catalog.make_date(b.fiscal_year + 1, 1, 1)
   and pg_catalog.lower(pg_catalog.btrim(r.category)) = pg_catalog.lower(pg_catalog.btrim(b.category))
  where b.status = 'active'
    and public.finance_can_review_request(b.department_id)
  group by b.id;
$$;

revoke all on function public.finance_budget_commitments() from public, anon;
grant execute on function public.finance_budget_commitments() to authenticated;

create index if not exists finance_approved_request_commitment_idx
  on public.finance_requests (department_id, needed_by, (pg_catalog.lower(pg_catalog.btrim(category))))
  include (amount)
  where status = 'approved';

