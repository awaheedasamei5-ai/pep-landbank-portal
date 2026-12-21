-- Run against V2 only. Every QA row is rolled back.
begin;
do $$
<<monthly_actuals_test>>
declare
  manager_id uuid := (select id from public.profiles where role='manager' and active limit 1);
  staff_id uuid := (select id from public.profiles where role<>'manager' and active limit 1);
  department_id uuid;
  budget_id uuid;
  request_id uuid;
  vault_id uuid;
  advance_id uuid;
  journal_id uuid;
  vendor_id uuid;
  bill_id uuid;
  result record;
begin
  if manager_id is null or staff_id is null then raise exception 'QA identities unavailable'; end if;
  perform set_config('request.jwt.claim.sub', manager_id::text, true);
  insert into public.finance_role_assignments(profile_id,finance_role,assigned_by,reason)
  values(manager_id,'finance_head',manager_id,'Rollback-only monthly actuals check');
  insert into public.finance_departments(name,created_by)
  values('QA monthly '||left(gen_random_uuid()::text,8),manager_id) returning id into department_id;
  insert into public.finance_budgets
    (department_id,fiscal_year,category,revision,amount,status,reason,created_by)
  values(department_id,2026,'QA services',1,100,'active','Rollback-only monthly plan',manager_id)
  returning id into budget_id;
  insert into public.finance_budget_months(budget_id,month_number,amount)
  select budget_id, n::smallint, case when n=12 then 100 else 0 end
  from pg_catalog.generate_series(1,12) n;

  insert into public.finance_requests
    (requester_id,department_id,route,category,purpose,amount,needed_by,status)
  values(staff_id,department_id,'department','QA services',
    'Rollback-only December services',30,'2026-12-01','approved') returning id into request_id;
  insert into public.finance_vaults(code,name,kind,custodian_profile_id,created_by)
  values('QA'||upper(left(replace(gen_random_uuid()::text,'-',''),12)),
    'QA monthly cash','cash',manager_id,manager_id) returning id into vault_id;
  insert into public.finance_vault_journals
    (kind,request_id,source_vault_id,amount,evidence_reference,idempotency_key,posted_by)
  values('request_advance',request_id,vault_id,30,'QA advance',gen_random_uuid(),manager_id)
  returning id into journal_id;
  insert into public.finance_vault_lines(journal_id,contra_account,side,amount)
  values(journal_id,'staff_advances','debit',30);
  insert into public.finance_vault_lines(journal_id,vault_id,side,amount)
  values(journal_id,vault_id,'credit',30);
  insert into public.finance_request_advances
    (request_id,source_vault_id,journal_id,amount,paid_on,evidence_reference,
      proof_path,idempotency_key,recorded_by)
  values(request_id,vault_id,journal_id,30,'2026-12-01','QA advance',
    request_id::text||'/'||gen_random_uuid()::text||'.pdf',gen_random_uuid(),manager_id)
  returning id into advance_id;
  insert into public.finance_vault_journals
    (kind,request_id,amount,evidence_reference,idempotency_key,posted_by)
  values('request_retirement',request_id,20,'QA receipt 1',gen_random_uuid(),manager_id)
  returning id into journal_id;
  insert into public.finance_vault_lines(journal_id,contra_account,side,amount)
  values(journal_id,'staff_request_expense','debit',20),
    (journal_id,'staff_advances','credit',20);
  insert into public.finance_request_retirements
    (advance_id,journal_id,amount,receipt_path,receipt_reference,merchant,
      expense_date,review_note,idempotency_key,reviewed_by)
  values(advance_id,journal_id,20,request_id::text||'/'||gen_random_uuid()::text||'.pdf',
    'QA receipt 1','QA merchant','2026-12-02','Rollback-only valid receipt',
    gen_random_uuid(),manager_id);

  insert into public.finance_vendors(legal_name,status,created_by)
  values('QA monthly vendor '||left(gen_random_uuid()::text,8),'active',manager_id)
  returning id into vendor_id;
  insert into public.finance_vendor_bills(vendor_id,vendor_name_snapshot,invoice_number,
    invoice_date,due_date,category,description,amount,status,created_by,approved_by,approved_at)
  values(vendor_id,'QA monthly vendor','QA-'||left(gen_random_uuid()::text,8),
    '2026-12-05','2026-12-05','QA services','Rollback-only vendor services',30,
    'approved',staff_id,manager_id,now()) returning id into bill_id;
  insert into public.finance_vault_journals
    (kind,vendor_bill_id,amount,evidence_reference,idempotency_key,posted_by)
  values('vendor_obligation',bill_id,30,'QA vendor bill',gen_random_uuid(),manager_id)
  returning id into journal_id;
  insert into public.finance_vault_lines(journal_id,contra_account,side,amount)
  values(journal_id,'vendor_expense','debit',30),
    (journal_id,'accounts_payable','credit',30);
  perform public.finance_classify_vendor_bill(bill_id,department_id,'QA December services');

  if (select count(*) from public.finance_budget_monthly_actuals()
      where finance_budget_monthly_actuals.budget_id=monthly_actuals_test.budget_id) <> 12 then
    raise exception 'Expected all twelve months';
  end if;
  select * into result from public.finance_budget_monthly_actuals() a
  where a.budget_id=monthly_actuals_test.budget_id and a.month_number=12;
  if result.plan_amount<>100 or result.staff_receipt_amount<>20
    or result.vendor_bill_amount<>30 or result.staff_receipt_count<>1
    or result.vendor_bill_count<>1 or result.unreconciled_staff_count<>0
    or result.unreconciled_vendor_count<>0 then
    raise exception 'December actuals or source counts are wrong';
  end if;
  if (select count(*) from public.finance_budget_expense_drill(budget_id,12,12,'all')) <> 2
    or (select sum(d.amount) from public.finance_budget_expense_drill(budget_id,12,12,'all') d) <> 50
    or (select count(*) from public.finance_budget_expense_drill(budget_id,12,12,'staff') d
        where d.source_kind='staff' and d.reconciled and d.source_label='QA merchant') <> 1
    or (select count(*) from public.finance_budget_expense_drill(budget_id,12,12,'vendor') d
        where d.source_kind='vendor' and d.reconciled and d.source_reference like 'QA-%') <> 1 then
    raise exception 'Budget drill sources do not reconcile to monthly actuals';
  end if;
  if exists(select 1 from public.finance_budget_expense_drill(budget_id,11,11,'all')) then
    raise exception 'Budget drill returned a source outside the requested month';
  end if;
  select * into result from public.finance_budget_monthly_actuals() a
  where a.budget_id=monthly_actuals_test.budget_id and a.month_number=11;
  if result.plan_amount<>0 or result.staff_receipt_amount<>0 or result.vendor_bill_amount<>0 then
    raise exception 'Empty month did not return zero actuals';
  end if;

  insert into public.finance_vault_journals
    (kind,request_id,amount,evidence_reference,idempotency_key,posted_by)
  values('request_retirement',request_id,5,'QA receipt 2',gen_random_uuid(),manager_id)
  returning id into journal_id;
  insert into public.finance_vault_lines(journal_id,contra_account,side,amount)
  values(journal_id,'staff_request_expense','debit',5),
    (journal_id,'staff_advances','credit',5);
  insert into public.finance_request_retirements
    (advance_id,journal_id,amount,receipt_path,receipt_reference,merchant,
      expense_date,review_note,idempotency_key,reviewed_by)
  values(advance_id,journal_id,4,request_id::text||'/'||gen_random_uuid()::text||'.pdf',
    'QA receipt 2','QA merchant','2026-12-03','Rollback-only mismatch',
    gen_random_uuid(),manager_id);
  select * into result from public.finance_budget_monthly_actuals() a
  where a.budget_id=monthly_actuals_test.budget_id and a.month_number=12;
  if result.staff_receipt_amount is not null or result.unreconciled_staff_count<>1
    or result.vendor_bill_amount<>30 then
    raise exception 'Mismatched receipt was published as actual';
  end if;
  if (select count(*) from public.finance_budget_expense_drill(budget_id,12,12,'staff') d
      where not d.reconciled and d.amount=4) <> 1 then
    raise exception 'Budget drill hid a mismatched posting';
  end if;
  perform set_config('request.jwt.claim.sub',staff_id::text,true);
  if exists(select 1 from public.finance_budget_monthly_actuals() a
    where a.budget_id=monthly_actuals_test.budget_id) then
    raise exception 'Ordinary Staff saw department actuals';
  end if;
  begin
    perform 1 from public.finance_budget_expense_drill(budget_id,12,12,'all');
    raise exception 'Ordinary Staff saw budget source documents';
  exception when others then
    if sqlerrm <> 'Budget detail is unavailable' then raise; end if;
  end;
end $$;
rollback;


