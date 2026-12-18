-- V2 only. The entire fixture, including role assignments, is rolled back.
begin;
do $$
<<finance_vendor_budget_classification>>
declare
  manager_id uuid := (select id from public.profiles where role = 'manager' and active limit 1);
  staff_id uuid := (select id from public.profiles where role <> 'manager' and active limit 1);
  department_id uuid;
  vendor_id uuid;
  bill_id uuid;
  journal_id uuid;
  denied boolean := false;
begin
  if manager_id is null or staff_id is null then raise exception 'QA identities unavailable'; end if;
  insert into public.finance_role_assignments(profile_id, finance_role, assigned_by, reason)
  values(manager_id, 'finance_head', manager_id, 'Rollback-only vendor classification check');
  insert into public.finance_departments(name, created_by)
  values('QA vendor ' || left(gen_random_uuid()::text, 8), manager_id)
  returning id into department_id;
  insert into public.finance_vendors(legal_name, status, created_by)
  values('QA vendor ' || left(gen_random_uuid()::text, 8), 'active', manager_id)
  returning id into vendor_id;
  insert into public.finance_vendor_bills(vendor_id, vendor_name_snapshot, invoice_number,
    invoice_date, due_date, category, description, amount, status, created_by, approved_by, approved_at)
  values(vendor_id, 'QA vendor', 'QA-' || left(gen_random_uuid()::text, 8),
    current_date, current_date, 'QA services', 'Rollback-only vendor expense', 50,
    'approved', staff_id, manager_id, now()) returning id into bill_id;
  insert into public.finance_vault_journals(kind, vendor_bill_id, amount,
    evidence_reference, idempotency_key, posted_by)
  values('vendor_obligation', bill_id, 50, 'QA bill posting', gen_random_uuid(), manager_id)
  returning id into journal_id;
  insert into public.finance_vault_lines(journal_id, contra_account, side, amount)
  values(journal_id, 'vendor_expense', 'debit', 50),
    (journal_id, 'accounts_payable', 'credit', 50);

  perform set_config('request.jwt.claim.sub', staff_id::text, true);
  begin
    perform public.finance_classify_vendor_bill(bill_id, department_id, 'QA staff must be denied');
  exception when insufficient_privilege then denied := true;
  end;
  if not denied then raise exception 'Staff classified vendor expense'; end if;

  perform set_config('request.jwt.claim.sub', manager_id::text, true);
  perform public.finance_classify_vendor_bill(bill_id, department_id, 'QA department expense');
  if not exists(select 1 from public.finance_vendor_budget_classifications c
    where c.bill_id = finance_vendor_budget_classification.bill_id
      and c.department_id = finance_vendor_budget_classification.department_id
      and c.obligation_journal_id = finance_vendor_budget_classification.journal_id
      and c.classified_by = finance_vendor_budget_classification.manager_id) then
    raise exception 'Posted bill was not linked to the department';
  end if;
  denied := false;
  begin
    perform public.finance_classify_vendor_bill(bill_id, department_id, 'QA duplicate attempt');
  exception when unique_violation then denied := true;
  end;
  if not denied then raise exception 'Classified bill was reassigned'; end if;
end $$;
rollback;

