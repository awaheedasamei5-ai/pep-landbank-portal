-- Staff requests are commitments. A disbursement is an accountable advance;
-- a reviewed receipt retires that advance as an expense. Neither RPC moves money.
alter table public.finance_vault_journals
  add column request_id uuid references public.finance_requests(id);
alter table public.finance_vault_journals drop constraint finance_vault_journals_kind_check;
alter table public.finance_vault_journals add constraint finance_vault_journals_kind_check
  check (kind in ('opening','bank_to_cash','reversal','vendor_obligation',
    'vendor_disbursement','vendor_disbursement_reversal','transport_disbursement',
    'transport_disbursement_reversal','request_advance','request_advance_reversal',
    'request_retirement'));
alter table public.finance_vault_journals drop constraint finance_vault_journals_check;
alter table public.finance_vault_journals add constraint finance_vault_journals_check check (
  (kind='opening' and source_vault_id is null and destination_vault_id is not null
    and reversal_of is null and vendor_bill_id is null and transport_allocation_id is null and request_id is null)
  or (kind='bank_to_cash' and source_vault_id is not null and destination_vault_id is not null
    and source_vault_id<>destination_vault_id and reversal_of is null
    and vendor_bill_id is null and transport_allocation_id is null and request_id is null)
  or (kind='reversal' and reversal_of is not null and vendor_bill_id is null
    and transport_allocation_id is null and request_id is null)
  or (kind='vendor_obligation' and vendor_bill_id is not null and source_vault_id is null
    and destination_vault_id is null and reversal_of is null and transport_allocation_id is null and request_id is null)
  or (kind='vendor_disbursement' and vendor_bill_id is not null and source_vault_id is not null
    and destination_vault_id is null and reversal_of is null and transport_allocation_id is null and request_id is null)
  or (kind='vendor_disbursement_reversal' and vendor_bill_id is not null
    and source_vault_id is not null and destination_vault_id is null
    and reversal_of is not null and transport_allocation_id is null and request_id is null)
  or (kind='transport_disbursement' and transport_allocation_id is not null
    and source_vault_id is not null and destination_vault_id is null
    and reversal_of is null and vendor_bill_id is null and request_id is null)
  or (kind='transport_disbursement_reversal' and transport_allocation_id is not null
    and source_vault_id is not null and destination_vault_id is null
    and reversal_of is not null and vendor_bill_id is null and request_id is null)
  or (kind='request_advance' and request_id is not null and source_vault_id is not null
    and destination_vault_id is null and reversal_of is null
    and vendor_bill_id is null and transport_allocation_id is null)
  or (kind='request_advance_reversal' and request_id is not null and source_vault_id is not null
    and destination_vault_id is null and reversal_of is not null
    and vendor_bill_id is null and transport_allocation_id is null)
  or (kind='request_retirement' and request_id is not null and source_vault_id is null
    and destination_vault_id is null and reversal_of is null
    and vendor_bill_id is null and transport_allocation_id is null)
);
alter table public.finance_vault_lines drop constraint finance_vault_lines_contra_account_check;
alter table public.finance_vault_lines add constraint finance_vault_lines_contra_account_check
  check (contra_account is null or contra_account in
    ('opening_equity','accounts_payable','vendor_expense','transport_expense',
      'staff_advances','staff_request_expense'));
create index finance_vault_journals_request_idx on public.finance_vault_journals(request_id,posted_at)
  where request_id is not null;

create table public.finance_request_advances (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.finance_requests(id),
  source_vault_id uuid not null references public.finance_vaults(id),
  journal_id uuid not null unique references public.finance_vault_journals(id),
  amount numeric(18,2) not null check(amount>0),
  paid_on date not null,
  evidence_reference text not null check(length(btrim(evidence_reference)) between 4 and 200),
  proof_path text not null unique check(length(proof_path) between 42 and 160),
  idempotency_key uuid not null unique,
  recorded_at timestamptz not null default now(),
  recorded_by uuid not null references public.profiles(id)
);
create index finance_request_advances_request_idx on public.finance_request_advances(request_id,recorded_at);
create unique index finance_request_advance_reference_idx
  on public.finance_request_advances(source_vault_id,lower(btrim(evidence_reference)));

create table public.finance_request_advance_reversals (
  id uuid primary key default gen_random_uuid(),
  advance_id uuid not null unique references public.finance_request_advances(id),
  journal_id uuid not null unique references public.finance_vault_journals(id),
  evidence_reference text not null check(length(btrim(evidence_reference)) between 4 and 200),
  reason text not null check(length(btrim(reason)) between 8 and 500),
  idempotency_key uuid not null unique,
  recorded_at timestamptz not null default now(),
  recorded_by uuid not null references public.profiles(id)
);

create table public.finance_request_retirements (
  id uuid primary key default gen_random_uuid(),
  advance_id uuid not null references public.finance_request_advances(id),
  journal_id uuid not null unique references public.finance_vault_journals(id),
  amount numeric(18,2) not null check(amount>0),
  receipt_path text not null unique check(length(receipt_path) between 42 and 160),
  receipt_reference text not null check(length(btrim(receipt_reference)) between 4 and 200),
  merchant text not null check(length(btrim(merchant)) between 2 and 200),
  expense_date date not null,
  review_note text not null check(length(btrim(review_note)) between 8 and 1000),
  idempotency_key uuid not null unique,
  reviewed_at timestamptz not null default now(),
  reviewed_by uuid not null references public.profiles(id)
);
create index finance_request_retirements_advance_idx
  on public.finance_request_retirements(advance_id,reviewed_at);

alter table public.finance_request_advances enable row level security;
alter table public.finance_request_advance_reversals enable row level security;
alter table public.finance_request_retirements enable row level security;
revoke all on public.finance_request_advances,public.finance_request_advance_reversals,
  public.finance_request_retirements from public,anon,authenticated;
grant select on public.finance_request_advances,public.finance_request_advance_reversals,
  public.finance_request_retirements to authenticated;
create policy finance_request_advance_read on public.finance_request_advances for select to authenticated
  using (public.finance_can_view_treasury() or exists(
    select 1 from public.finance_requests r join public.profiles p on p.id=r.requester_id
    where r.id=request_id and r.requester_id=(select auth.uid()) and p.active));
create policy finance_request_retirement_read on public.finance_request_retirements for select to authenticated
  using (public.finance_can_view_treasury() or exists(
    select 1 from public.finance_request_advances a
    join public.finance_requests r on r.id=a.request_id
    join public.profiles p on p.id=r.requester_id
    where a.id=advance_id and r.requester_id=(select auth.uid()) and p.active));
create policy finance_request_advance_reversal_read on public.finance_request_advance_reversals
  for select to authenticated using (public.finance_can_view_treasury() or exists(
    select 1 from public.finance_request_advances a
      join public.finance_requests r on r.id=a.request_id
      join public.profiles p on p.id=r.requester_id
    where a.id=advance_id and r.requester_id=(select auth.uid()) and p.active));
create trigger finance_request_advance_immutable before update or delete on public.finance_request_advances
  for each row execute function app_finance_private.block_vendor_payment_mutation();
create trigger finance_request_advance_reversal_immutable before update or delete on public.finance_request_advance_reversals
  for each row execute function app_finance_private.block_vendor_payment_mutation();
create trigger finance_request_retirement_immutable before update or delete on public.finance_request_retirements
  for each row execute function app_finance_private.block_vendor_payment_mutation();

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values('finance-request-proofs','finance-request-proofs',false,5242880,
    array['application/pdf','image/jpeg','image/png']) on conflict(id) do nothing;
create policy finance_request_proof_read on storage.objects for select to authenticated
  using (bucket_id='finance-request-proofs' and exists(
    select 1 from public.finance_requests r where r.id::text=(storage.foldername(name))[1]
      and (r.requester_id=(select auth.uid()) or public.finance_can_view_treasury())));
create policy finance_request_proof_insert on storage.objects for insert to authenticated
  with check (bucket_id='finance-request-proofs'
    and storage.filename(name) ~ '^[0-9a-f-]{36}\.(pdf|jpg|jpeg|png)$'
    and exists(select 1 from public.finance_requests r
      where r.id::text=(storage.foldername(name))[1] and r.status='approved'
        and (r.requester_id=(select auth.uid()) or exists(
          select 1 from public.finance_role_assignments a join public.profiles p on p.id=a.profile_id
          where a.profile_id=(select auth.uid()) and a.finance_role='finance_head'
            and a.revoked_at is null and p.active))));
create or replace function public.finance_record_request_advance(
  p_request_id uuid,p_vault_id uuid,p_amount numeric,p_paid_on date,
  p_evidence_reference text,p_proof_path text,p_idempotency_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=app_finance_private.require_finance_head();
  v_request public.finance_requests%rowtype; v_vault public.finance_vaults%rowtype;
  v_existing public.finance_request_advances%rowtype; v_journal uuid; v_id uuid;
  v_paid numeric; v_balance numeric;
begin
  if p_idempotency_key is null or p_request_id is null or p_vault_id is null
    or p_amount is null or p_amount<=0 or round(p_amount,2)<>p_amount
    or p_paid_on is null or p_paid_on>current_date
    or length(btrim(coalesce(p_evidence_reference,''))) not between 4 and 200
    or p_proof_path is null or p_proof_path !~
      ('^'||p_request_id::text||'/[0-9a-f-]{36}\.(pdf|jpg|jpeg|png)$') then
    raise exception 'Enter a valid approved request, vault, amount, date, reference and proof.' using errcode='22023';
  end if;
  select * into v_existing from public.finance_request_advances where idempotency_key=p_idempotency_key;
  if found then
    if v_existing.request_id<>p_request_id or v_existing.source_vault_id<>p_vault_id
      or v_existing.amount<>p_amount or v_existing.paid_on<>p_paid_on
      or v_existing.evidence_reference<>btrim(p_evidence_reference)
      or v_existing.proof_path<>p_proof_path then
      raise exception 'Payment key was reused for different details.' using errcode='22023'; end if;
    return v_existing.id;
  end if;
  select * into v_request from public.finance_requests where id=p_request_id for update;
  if not found or v_request.status<>'approved' then
    raise exception 'Only an approved request can be paid.' using errcode='22023'; end if;
  select * into v_vault from public.finance_vaults where id=p_vault_id for update;
  if not found or not v_vault.active then
    raise exception 'Choose an active funding vault.' using errcode='22023'; end if;
  select coalesce(sum(a.amount),0) into v_paid from public.finance_request_advances a
    where a.request_id=p_request_id and not exists(
      select 1 from public.finance_request_advance_reversals rev where rev.advance_id=a.id);
  if v_paid+p_amount>v_request.amount then
    raise exception 'Payment exceeds the approved request.' using errcode='22023'; end if;
  select coalesce(sum(case when side='debit' then amount else -amount end),0)
    into v_balance from public.finance_vault_lines where vault_id=p_vault_id;
  if v_balance<p_amount then
    raise exception 'Insufficient recorded vault balance.' using errcode='22023'; end if;
  if not exists(select 1 from storage.objects where bucket_id='finance-request-proofs'
      and name=p_proof_path)
    or exists(select 1 from public.finance_request_advances where proof_path=p_proof_path)
    or exists(select 1 from public.finance_request_retirements where receipt_path=p_proof_path) then
    raise exception 'Upload a new private payment proof.' using errcode='22023'; end if;
  insert into public.finance_vault_journals
    (kind,request_id,source_vault_id,amount,evidence_reference,note,idempotency_key,posted_by)
  values('request_advance',p_request_id,p_vault_id,p_amount,btrim(p_evidence_reference),
    'Accountable staff advance',p_idempotency_key,v_actor) returning id into v_journal;
  insert into public.finance_vault_lines(journal_id,contra_account,side,amount)
    values(v_journal,'staff_advances','debit',p_amount);
  insert into public.finance_vault_lines(journal_id,vault_id,side,amount)
    values(v_journal,p_vault_id,'credit',p_amount);
  insert into public.finance_request_advances
    (request_id,source_vault_id,journal_id,amount,paid_on,evidence_reference,
      proof_path,idempotency_key,recorded_by)
  values(p_request_id,p_vault_id,v_journal,p_amount,p_paid_on,btrim(p_evidence_reference),
    p_proof_path,p_idempotency_key,v_actor) returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.finance_record_request_advance(uuid,uuid,numeric,date,text,text,uuid) from public,anon;
grant execute on function public.finance_record_request_advance(uuid,uuid,numeric,date,text,text,uuid) to authenticated;

create or replace function public.finance_reverse_request_advance(
  p_advance_id uuid,p_evidence_reference text,p_reason text,p_idempotency_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=app_finance_private.require_manager();
  v_advance public.finance_request_advances%rowtype;
  v_existing public.finance_request_advance_reversals%rowtype;
  v_journal uuid; v_id uuid;
begin
  if p_idempotency_key is null or length(btrim(coalesce(p_evidence_reference,''))) not between 4 and 200
    or length(btrim(coalesce(p_reason,''))) not between 8 and 500 then
    raise exception 'A reference and reversal reason are required.' using errcode='22023'; end if;
  select * into v_existing from public.finance_request_advance_reversals
    where idempotency_key=p_idempotency_key;
  if found then
    if v_existing.advance_id<>p_advance_id
      or v_existing.evidence_reference<>btrim(p_evidence_reference)
      or v_existing.reason<>btrim(p_reason) then
      raise exception 'Reversal key was reused for different details.' using errcode='22023'; end if;
    return v_existing.id;
  end if;
  select * into v_advance from public.finance_request_advances where id=p_advance_id for update;
  if not found then raise exception 'Advance not found.' using errcode='22023'; end if;
  if v_advance.recorded_by=v_actor then
    raise exception 'The payment recorder cannot reverse it.' using errcode='42501'; end if;
  if exists(select 1 from public.finance_request_advance_reversals where advance_id=p_advance_id) then
    raise exception 'Advance already reversed.' using errcode='22023'; end if;
  if exists(select 1 from public.finance_request_retirements where advance_id=p_advance_id)
    or exists(select 1 from public.finance_request_receipt_submissions
      where advance_id=p_advance_id and status='pending') then
    raise exception 'Resolve submitted or retired receipts before reversing the advance.' using errcode='23514'; end if;
  perform 1 from public.finance_vaults where id=v_advance.source_vault_id for update;
  insert into public.finance_vault_journals
    (kind,request_id,source_vault_id,amount,evidence_reference,note,idempotency_key,reversal_of,posted_by)
  values('request_advance_reversal',v_advance.request_id,v_advance.source_vault_id,
    v_advance.amount,btrim(p_evidence_reference),btrim(p_reason),p_idempotency_key,
    v_advance.journal_id,v_actor) returning id into v_journal;
  insert into public.finance_vault_lines(journal_id,vault_id,side,amount)
    values(v_journal,v_advance.source_vault_id,'debit',v_advance.amount);
  insert into public.finance_vault_lines(journal_id,contra_account,side,amount)
    values(v_journal,'staff_advances','credit',v_advance.amount);
  insert into public.finance_request_advance_reversals
    (advance_id,journal_id,evidence_reference,reason,idempotency_key,recorded_by)
  values(p_advance_id,v_journal,btrim(p_evidence_reference),btrim(p_reason),
    p_idempotency_key,v_actor) returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.finance_reverse_request_advance(uuid,text,text,uuid) from public,anon;
grant execute on function public.finance_reverse_request_advance(uuid,text,text,uuid) to authenticated;

create or replace function app_finance_private.retire_request_advance(
  p_advance_id uuid,p_amount numeric,p_expense_date date,p_merchant text,
  p_receipt_reference text,p_receipt_path text,p_review_note text,p_idempotency_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=app_finance_private.require_manager();
  v_advance public.finance_request_advances%rowtype;
  v_existing public.finance_request_retirements%rowtype;
  v_retired numeric; v_journal uuid; v_id uuid;
begin
  if p_idempotency_key is null or p_advance_id is null or p_amount is null or p_amount<=0
    or round(p_amount,2)<>p_amount or p_expense_date is null or p_expense_date>current_date
    or length(btrim(coalesce(p_merchant,''))) not between 2 and 200
    or length(btrim(coalesce(p_receipt_reference,''))) not between 4 and 200
    or length(btrim(coalesce(p_review_note,''))) not between 8 and 1000 then
    raise exception 'Enter the receipt, merchant, date, amount and review note.' using errcode='22023'; end if;
  select * into v_existing from public.finance_request_retirements where idempotency_key=p_idempotency_key;
  if found then
    if v_existing.advance_id<>p_advance_id or v_existing.amount<>p_amount
      or v_existing.expense_date<>p_expense_date or v_existing.merchant<>btrim(p_merchant)
      or v_existing.receipt_reference<>btrim(p_receipt_reference)
      or v_existing.receipt_path<>p_receipt_path
      or v_existing.review_note<>btrim(p_review_note) then
      raise exception 'Retirement key was reused for different details.' using errcode='22023'; end if;
    return v_existing.id;
  end if;
  select * into v_advance from public.finance_request_advances where id=p_advance_id for update;
  if not found then raise exception 'Advance not found.' using errcode='22023'; end if;
  if exists(select 1 from public.finance_request_advance_reversals where advance_id=p_advance_id) then
    raise exception 'Reversed advances cannot be retired.' using errcode='22023'; end if;
  if p_expense_date<v_advance.paid_on then
    raise exception 'Expense date cannot precede payment.' using errcode='22023'; end if;
  if v_advance.recorded_by=v_actor then
    raise exception 'The payment recorder cannot review its own receipt.' using errcode='42501'; end if;
  if p_receipt_path is null or p_receipt_path !~
      ('^'||v_advance.request_id::text||'/[0-9a-f-]{36}\.(pdf|jpg|jpeg|png)$') then
    raise exception 'Choose a receipt for the same request.' using errcode='22023'; end if;
  select coalesce(sum(amount),0) into v_retired from public.finance_request_retirements
    where advance_id=p_advance_id;
  if v_retired+p_amount>v_advance.amount then
    raise exception 'Retirement exceeds the paid advance.' using errcode='22023'; end if;
  if not exists(select 1 from storage.objects where bucket_id='finance-request-proofs'
      and name=p_receipt_path)
    or exists(select 1 from public.finance_request_advances where proof_path=p_receipt_path)
    or exists(select 1 from public.finance_request_retirements where receipt_path=p_receipt_path) then
    raise exception 'Upload a new private receipt.' using errcode='22023'; end if;
  insert into public.finance_vault_journals
    (kind,request_id,amount,evidence_reference,note,idempotency_key,posted_by)
  values('request_retirement',v_advance.request_id,p_amount,btrim(p_receipt_reference),
    btrim(p_review_note),p_idempotency_key,v_actor) returning id into v_journal;
  insert into public.finance_vault_lines(journal_id,contra_account,side,amount)
    values(v_journal,'staff_request_expense','debit',p_amount),
      (v_journal,'staff_advances','credit',p_amount);
  insert into public.finance_request_retirements
    (advance_id,journal_id,amount,receipt_path,receipt_reference,merchant,expense_date,
      review_note,idempotency_key,reviewed_by)
  values(p_advance_id,v_journal,p_amount,p_receipt_path,btrim(p_receipt_reference),
    btrim(p_merchant),p_expense_date,btrim(p_review_note),p_idempotency_key,v_actor)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function app_finance_private.retire_request_advance(uuid,numeric,date,text,text,text,text,uuid)
  from public,anon,authenticated;

create table public.finance_request_receipt_submissions (
  id uuid primary key default gen_random_uuid(),
  advance_id uuid not null references public.finance_request_advances(id),
  amount numeric(18,2) not null check(amount>0),
  receipt_path text not null unique check(length(receipt_path) between 42 and 160),
  receipt_reference text not null check(length(btrim(receipt_reference)) between 4 and 200),
  merchant text not null check(length(btrim(merchant)) between 2 and 200),
  expense_date date not null,
  status text not null default 'pending' check(status in ('pending','accepted','rejected')),
  submitted_at timestamptz not null default now(),
  submitted_by uuid not null references public.profiles(id),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id),
  review_note text,
  retirement_id uuid unique references public.finance_request_retirements(id),
  check ((status='pending' and reviewed_at is null and reviewed_by is null
    and retirement_id is null) or (status='rejected' and reviewed_at is not null
    and reviewed_by is not null and retirement_id is null) or
    (status='accepted' and reviewed_at is not null and reviewed_by is not null
      and retirement_id is not null))
);
create index finance_request_receipt_queue_idx
  on public.finance_request_receipt_submissions(status,submitted_at);
alter table public.finance_request_receipt_submissions enable row level security;
revoke all on public.finance_request_receipt_submissions from public,anon,authenticated;
grant select on public.finance_request_receipt_submissions to authenticated;
create policy finance_request_receipt_read on public.finance_request_receipt_submissions
  for select to authenticated using (public.finance_can_view_treasury() or exists(
    select 1 from public.finance_request_advances a
      join public.finance_requests r on r.id=a.request_id
      join public.profiles p on p.id=r.requester_id
    where a.id=advance_id and r.requester_id=(select auth.uid()) and p.active));

create policy finance_request_proof_delete_unlinked on storage.objects for delete to authenticated
  using (bucket_id='finance-request-proofs' and exists(
    select 1 from public.finance_requests r where r.id::text=(storage.foldername(name))[1]
      and (r.requester_id=(select auth.uid()) or public.finance_can_view_treasury()))
    and not exists(select 1 from public.finance_request_advances a where a.proof_path=name)
    and not exists(select 1 from public.finance_request_receipt_submissions s where s.receipt_path=name));

create or replace function public.finance_submit_request_receipt(
  p_advance_id uuid,p_amount numeric,p_expense_date date,p_merchant text,
  p_receipt_reference text,p_receipt_path text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_advance public.finance_request_advances%rowtype;
  v_retired numeric; v_pending numeric; v_id uuid;
begin
  if v_actor is null or not exists(select 1 from public.profiles where id=v_actor and active) then
    raise exception 'Active staff access required.' using errcode='42501'; end if;
  if p_advance_id is null or p_amount is null or p_amount<=0 or round(p_amount,2)<>p_amount
    or p_expense_date is null or p_expense_date>current_date
    or length(btrim(coalesce(p_merchant,''))) not between 2 and 200
    or length(btrim(coalesce(p_receipt_reference,''))) not between 4 and 200 then
    raise exception 'Enter a valid receipt amount, date, merchant and reference.' using errcode='22023'; end if;
  select * into v_advance from public.finance_request_advances where id=p_advance_id for update;
  if not found or (not exists(select 1 from public.finance_requests r where r.id=v_advance.request_id
    and r.requester_id=v_actor) and not exists(
      select 1 from public.finance_role_assignments a
      where a.profile_id=v_actor and a.finance_role='finance_head' and a.revoked_at is null)) then
    raise exception 'Advance not found or unavailable.' using errcode='42501'; end if;
  if p_expense_date<v_advance.paid_on then
    raise exception 'Expense date cannot precede payment.' using errcode='22023'; end if;
  if exists(select 1 from public.finance_request_advance_reversals where advance_id=p_advance_id) then
    raise exception 'Reversed advances cannot receive receipts.' using errcode='22023'; end if;
  if p_receipt_path is null or p_receipt_path !~
      ('^'||v_advance.request_id::text||'/[0-9a-f-]{36}\.(pdf|jpg|jpeg|png)$') then
    raise exception 'Choose a receipt for the same request.' using errcode='22023'; end if;
  select coalesce(sum(amount),0) into v_retired from public.finance_request_retirements
    where advance_id=p_advance_id;
  select coalesce(sum(amount),0) into v_pending from public.finance_request_receipt_submissions
    where advance_id=p_advance_id and status='pending';
  if v_retired+v_pending+p_amount>v_advance.amount then
    raise exception 'Receipts exceed the remaining accountable advance.' using errcode='22023'; end if;
  if not exists(select 1 from storage.objects where bucket_id='finance-request-proofs'
      and name=p_receipt_path)
    or exists(select 1 from public.finance_request_advances where proof_path=p_receipt_path)
    or exists(select 1 from public.finance_request_receipt_submissions where receipt_path=p_receipt_path) then
    raise exception 'Upload a new private receipt.' using errcode='22023'; end if;
  insert into public.finance_request_receipt_submissions
    (advance_id,amount,receipt_path,receipt_reference,merchant,expense_date,submitted_by)
  values(p_advance_id,p_amount,p_receipt_path,btrim(p_receipt_reference),
    btrim(p_merchant),p_expense_date,v_actor) returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.finance_submit_request_receipt(uuid,numeric,date,text,text,text) from public,anon;
grant execute on function public.finance_submit_request_receipt(uuid,numeric,date,text,text,text) to authenticated;

create or replace function public.finance_review_request_receipt(
  p_submission_id uuid,p_action text,p_review_note text,p_idempotency_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=app_finance_private.require_manager();
  v_submission public.finance_request_receipt_submissions%rowtype;
  v_retirement uuid;
begin
  if p_action not in ('accept','reject') or p_idempotency_key is null
    or length(btrim(coalesce(p_review_note,''))) not between 8 and 1000 then
    raise exception 'Choose a decision and explain the receipt review.' using errcode='22023'; end if;
  select * into v_submission from public.finance_request_receipt_submissions
    where id=p_submission_id for update;
  if not found then raise exception 'Receipt submission not found.' using errcode='22023'; end if;
  if v_submission.status<>'pending' then
    raise exception 'Receipt has already been reviewed.' using errcode='22023'; end if;
  if v_submission.submitted_by=v_actor then
    raise exception 'The receipt submitter cannot review it.' using errcode='42501'; end if;
  if p_action='accept' then
    v_retirement:=app_finance_private.retire_request_advance(
      v_submission.advance_id,v_submission.amount,v_submission.expense_date,
      v_submission.merchant,v_submission.receipt_reference,v_submission.receipt_path,
      p_review_note,p_idempotency_key);
  end if;
  update public.finance_request_receipt_submissions set
    status=case when p_action='accept' then 'accepted' else 'rejected' end,
    reviewed_at=now(),reviewed_by=v_actor,review_note=btrim(p_review_note),
    retirement_id=v_retirement where id=p_submission_id;
  return v_retirement;
end;
$$;
revoke all on function public.finance_review_request_receipt(uuid,text,text,uuid) from public,anon;
grant execute on function public.finance_review_request_receipt(uuid,text,text,uuid) to authenticated;

