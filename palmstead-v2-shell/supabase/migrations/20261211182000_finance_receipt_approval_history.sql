-- Future approvals capture the rows that made up their saved balance.
-- Historical receipts and the originals in Storage are left intact.
create table public.finance_receipt_approval_history (
  payment_id uuid primary key references public.payments(id) on delete cascade,
  payments jsonb not null check (jsonb_typeof(payments) = 'array')
);
alter table public.finance_receipt_approval_history enable row level security;
revoke all on public.finance_receipt_approval_history from public, anon, authenticated;
grant select on public.finance_receipt_approval_history to authenticated;

-- Inherit existing payment visibility for the receipt and every history row.
-- If a viewer cannot see the complete history, withhold it instead of
-- presenting a partial list as a reconciliation of the approved total.
create policy finance_receipt_approval_history_select
on public.finance_receipt_approval_history for select to authenticated
using (
  exists (
    select 1 from public.payments p
    where p.id = finance_receipt_approval_history.payment_id and p.status = 'approved'
  )
  and not exists (
    select 1 from jsonb_array_elements(finance_receipt_approval_history.payments) as entry(item)
    where not exists (
      select 1 from public.payments visible
      where visible.id = (entry.item->>'id')::uuid
    )
  )
);

create function public.capture_finance_receipt_approval_history()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  history jsonb;
  paid numeric;
begin
  if new.status is distinct from 'approved' or old.status is not distinct from new.status
     or new.lead_id is null or new.approval_snapshot_is_legacy is distinct from false
     or new.paid_after_approval is null or new.balance_after_approval is null
     or new.contract_total_at_approval is null then
    return new;
  end if;

  -- Payment approval already locks the linked lead. Read the ledger within
  -- that transaction, after the current payment becomes approved.
  select jsonb_agg(jsonb_build_object(
      'id', p.id, 'amount', p.amount, 'payment_date', p.payment_date,
      'payment_method', p.payment_method, 'reference_number', p.reference_number,
      'receipt_number', p.receipt_number
    ) order by (p.id = new.id), p.decided_at nulls first, p.id), sum(p.amount)
  into history, paid
  from public.payments p
  where p.lead_id = new.lead_id and p.status = 'approved';

  if history is not null and paid = new.paid_after_approval then
    insert into public.finance_receipt_approval_history(payment_id, payments)
    values (new.id, history) on conflict (payment_id) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.capture_finance_receipt_approval_history() from public, anon, authenticated;

create trigger payments_capture_finance_receipt_approval_history
  after update of status on public.payments
  for each row execute function public.capture_finance_receipt_approval_history();
