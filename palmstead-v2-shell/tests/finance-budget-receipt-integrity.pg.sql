-- Run against V2 only. All records are rolled back, including on success.
begin;
do $$
declare
  manager_id uuid := (select id from public.profiles where role='manager' and active limit 1);
  staff_id uuid := (select id from public.profiles where role<>'manager' and active limit 1);
  department_id uuid;
  v_budget_id uuid;
  request_id uuid;
  vault_id uuid;
  advance_id uuid;
  advance_journal_id uuid;
  receipt_journal_id uuid;
  receipt_count bigint;
  bad_count bigint;
  receipt_amount numeric;
  shown numeric;
begin
  if manager_id is null or staff_id is null then raise exception 'QA identities unavailable'; end if;
  perform set_config('request.jwt.claim.sub', manager_id::text, true);
  insert into public.finance_departments(name,created_by)
  values('QA reconcile '||left(gen_random_uuid()::text,8),manager_id) returning id into department_id;
  insert into public.finance_budgets
    (department_id,fiscal_year,category,revision,amount,status,reason,created_by)
  values(department_id,2026,'QA supplies',1,100,'active','Rollback-only reconciliation',manager_id)
  returning id into v_budget_id;
  insert into public.finance_requests
    (requester_id,department_id,route,category,purpose,amount,needed_by,status)
  values(manager_id,department_id,'department','QA supplies',
    'Rollback-only receipt review',30,'2026-12-01','approved') returning id into request_id;
  insert into public.finance_vaults(code,name,kind,custodian_profile_id,created_by)
  values('QA'||upper(left(replace(gen_random_uuid()::text,'-',''),12)),
    'QA rollback cash','cash',manager_id,manager_id) returning id into vault_id;
  insert into public.finance_vault_journals
    (kind,request_id,source_vault_id,amount,evidence_reference,idempotency_key,posted_by)
  values('request_advance',request_id,vault_id,30,'QA advance',gen_random_uuid(),manager_id)
  returning id into advance_journal_id;
  insert into public.finance_vault_lines(journal_id,contra_account,side,amount)
  values(advance_journal_id,'staff_advances','debit',30);
  insert into public.finance_vault_lines(journal_id,vault_id,side,amount)
  values(advance_journal_id,vault_id,'credit',30);
  insert into public.finance_request_advances
    (request_id,source_vault_id,journal_id,amount,paid_on,evidence_reference,
      proof_path,idempotency_key,recorded_by)
  values(request_id,vault_id,advance_journal_id,30,'2026-12-01','QA advance',
    request_id::text||'/'||gen_random_uuid()::text||'.pdf',gen_random_uuid(),manager_id)
  returning id into advance_id;
  insert into public.finance_vault_journals
    (kind,request_id,amount,evidence_reference,idempotency_key,posted_by)
  values('request_retirement',request_id,20,'QA receipt 1',gen_random_uuid(),manager_id)
  returning id into receipt_journal_id;
  insert into public.finance_vault_lines(journal_id,contra_account,side,amount)
  values(receipt_journal_id,'staff_request_expense','debit',20),
    (receipt_journal_id,'staff_advances','credit',20);
  insert into public.finance_request_retirements
    (advance_id,journal_id,amount,receipt_path,receipt_reference,merchant,
      expense_date,review_note,idempotency_key,reviewed_by)
  values(advance_id,receipt_journal_id,20,
    request_id::text||'/'||gen_random_uuid()::text||'.pdf',
    'QA receipt 1','QA merchant','2026-12-02','Rollback-only valid receipt',
    gen_random_uuid(),manager_id);
  select i.receipt_count,i.unreconciled_count,i.receipt_amount
    into receipt_count,bad_count,receipt_amount
  from public.finance_budget_receipt_integrity() i where i.budget_id=v_budget_id;
  select verified_expense into shown from public.finance_budget_verified_expense()
    where finance_budget_verified_expense.budget_id=v_budget_id;
  if receipt_count<>1 or bad_count<>0 or receipt_amount<>20 or shown<>20 then
    raise exception 'Valid receipt failed integrity check';
  end if;
  insert into public.finance_vault_journals
    (kind,request_id,amount,evidence_reference,idempotency_key,posted_by)
  values('request_retirement',request_id,5,'QA receipt 2',gen_random_uuid(),manager_id)
  returning id into receipt_journal_id;
  insert into public.finance_vault_lines(journal_id,contra_account,side,amount)
  values(receipt_journal_id,'staff_request_expense','debit',5),
    (receipt_journal_id,'staff_advances','credit',5);
  insert into public.finance_request_retirements
    (advance_id,journal_id,amount,receipt_path,receipt_reference,merchant,
      expense_date,review_note,idempotency_key,reviewed_by)
  values(advance_id,receipt_journal_id,4,
    request_id::text||'/'||gen_random_uuid()::text||'.pdf',
    'QA receipt 2','QA merchant','2026-12-03','Rollback-only mismatched receipt',
    gen_random_uuid(),manager_id);
  select i.receipt_count,i.unreconciled_count,i.receipt_amount
    into receipt_count,bad_count,receipt_amount
  from public.finance_budget_receipt_integrity() i where i.budget_id=v_budget_id;
  if receipt_count<>2 or bad_count<>1 or receipt_amount<>24 then
    raise exception 'Mismatch was not detected';
  end if;
  if exists(select 1 from public.finance_budget_verified_expense() i where i.budget_id=v_budget_id) then
    raise exception 'Unreconciled amount was published';
  end if;
  perform set_config('request.jwt.claim.sub',staff_id::text,true);
  if exists(select 1 from public.finance_budget_receipt_integrity() i where i.budget_id=v_budget_id) then
    raise exception 'Staff saw another department budget';
  end if;
end $$;
rollback;

