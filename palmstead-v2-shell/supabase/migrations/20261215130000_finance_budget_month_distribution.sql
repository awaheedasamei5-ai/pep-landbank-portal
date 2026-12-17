-- A budget's month allocation belongs to its immutable approved revision.
-- Drafts can be prepared again; activation requires all twelve amounts to sum
-- exactly to the approved annual amount. No distribution is inferred silently.
create table public.finance_budget_months (
  budget_id uuid not null references public.finance_budgets(id) on delete cascade,
  month_number smallint not null check (month_number between 1 and 12),
  amount numeric(18,2) not null check (amount >= 0),
  primary key (budget_id, month_number)
);

alter table public.finance_budget_months enable row level security;
revoke all on public.finance_budget_months from public, anon;
grant select on public.finance_budget_months to authenticated;
create policy finance_budget_months_read on public.finance_budget_months
  for select to authenticated using (
    exists (select 1 from public.finance_budgets b
      where b.id = budget_id and public.finance_can_review_request(b.department_id))
  );

create or replace function public.finance_set_budget_months(p_budget_id uuid, p_amounts numeric[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := app_finance_private.require_manager();
  v_budget public.finance_budgets%rowtype;
begin
  select * into v_budget from public.finance_budgets where id=p_budget_id for update;
  if not found or v_budget.status <> 'draft' then
    raise exception 'Only a draft budget can be distributed.' using errcode='22023';
  end if;
  if pg_catalog.array_length(p_amounts, 1) is distinct from 12
    or pg_catalog.array_ndims(p_amounts) is distinct from 1
    or exists (select 1 from pg_catalog.unnest(p_amounts) as monthly(value)
      where value is null or value < 0 or value <> pg_catalog.round(value, 2))
    or (select sum(value) from pg_catalog.unnest(p_amounts) as monthly(value)) <> v_budget.amount then
    raise exception 'Enter twelve nonnegative monthly amounts that exactly equal the annual plan.'
      using errcode='22023';
  end if;

  delete from public.finance_budget_months where budget_id=p_budget_id;
  insert into public.finance_budget_months(budget_id, month_number, amount)
    select p_budget_id, month_number::smallint, p_amounts[month_number]
    from pg_catalog.generate_series(1,12) as months(month_number);
end;
$$;
revoke all on function public.finance_set_budget_months(uuid,numeric[]) from public, anon;
grant execute on function public.finance_set_budget_months(uuid,numeric[]) to authenticated;

create or replace function public.finance_create_distributed_budget(
  p_department_id uuid, p_fiscal_year integer, p_category text,
  p_amount numeric, p_reason text, p_monthly_amounts numeric[]
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  v_id := public.finance_create_budget(
    p_department_id,p_fiscal_year,p_category,p_amount,p_reason
  );
  perform public.finance_set_budget_months(v_id,p_monthly_amounts);
  return v_id;
end;
$$;
revoke all on function public.finance_create_distributed_budget(uuid,integer,text,numeric,text,numeric[])
  from public, anon;
grant execute on function public.finance_create_distributed_budget(uuid,integer,text,numeric,text,numeric[])
  to authenticated;

create or replace function public.finance_activate_budget(p_budget_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app_finance_private.require_finance_head(); v_budget public.finance_budgets%rowtype;
begin
  select * into v_budget from public.finance_budgets where id=p_budget_id for update;
  if not found or v_budget.status <> 'draft' then
    raise exception 'Budget draft not found.' using errcode='22023';
  end if;
  if v_budget.created_by=v_actor then
    raise exception 'Another Finance Head must activate this draft.' using errcode='42501';
  end if;
  if (select count(*) from public.finance_budget_months where budget_id=p_budget_id) <> 12
    or (select sum(amount) from public.finance_budget_months where budget_id=p_budget_id) <> v_budget.amount then
    raise exception 'Complete the twelve-month distribution before activation.' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    v_budget.department_id::text || v_budget.fiscal_year::text || pg_catalog.lower(pg_catalog.btrim(v_budget.category)),0));
  update public.finance_budgets set status='superseded'
    where department_id=v_budget.department_id and fiscal_year=v_budget.fiscal_year
      and pg_catalog.lower(pg_catalog.btrim(category))=pg_catalog.lower(pg_catalog.btrim(v_budget.category))
      and status='active';
  update public.finance_budgets set status='active',activated_at=pg_catalog.now(),activated_by=v_actor
    where id=p_budget_id;
end;
$$;
revoke all on function public.finance_activate_budget(uuid) from public,anon;
grant execute on function public.finance_activate_budget(uuid) to authenticated;

