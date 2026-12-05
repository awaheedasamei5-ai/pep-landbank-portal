-- A confirmed external transport payment is recorded against an approved weekly
-- allocation and the existing vault ledger. No transfer is initiated here.
alter table public.finance_vault_journals
  add column transport_allocation_id uuid references public.finance_transport_allocations(id);
alter table public.finance_vault_journals drop constraint finance_vault_journals_kind_check;
alter table public.finance_vault_journals add constraint finance_vault_journals_kind_check
  check (kind in ('opening','bank_to_cash','reversal','vendor_obligation',
    'vendor_disbursement','vendor_disbursement_reversal',
    'transport_disbursement','transport_disbursement_reversal'));
alter table public.finance_vault_journals drop constraint finance_vault_journals_check;
alter table public.finance_vault_journals add constraint finance_vault_journals_check check (
  (kind='opening' and source_vault_id is null and destination_vault_id is not null
    and reversal_of is null and vendor_bill_id is null and transport_allocation_id is null)
  or (kind='bank_to_cash' and source_vault_id is not null and destination_vault_id is not null
    and source_vault_id<>destination_vault_id and reversal_of is null
    and vendor_bill_id is null and transport_allocation_id is null)
  or (kind='reversal' and reversal_of is not null and vendor_bill_id is null
    and transport_allocation_id is null)
  or (kind='vendor_obligation' and vendor_bill_id is not null and source_vault_id is null
    and destination_vault_id is null and reversal_of is null and transport_allocation_id is null)
  or (kind='vendor_disbursement' and vendor_bill_id is not null and source_vault_id is not null
    and destination_vault_id is null and reversal_of is null and transport_allocation_id is null)
  or (kind='vendor_disbursement_reversal' and vendor_bill_id is not null
    and source_vault_id is not null and destination_vault_id is null
    and reversal_of is not null and transport_allocation_id is null)
  or (kind='transport_disbursement' and transport_allocation_id is not null
    and source_vault_id is not null and destination_vault_id is null
    and reversal_of is null and vendor_bill_id is null)
  or (kind='transport_disbursement_reversal' and transport_allocation_id is not null
    and source_vault_id is not null and destination_vault_id is null
    and reversal_of is not null and vendor_bill_id is null)
);
create index finance_vault_journals_transport_idx
  on public.finance_vault_journals(transport_allocation_id,posted_at)
  where transport_allocation_id is not null;
alter table public.finance_vault_lines drop constraint finance_vault_lines_contra_account_check;
alter table public.finance_vault_lines add constraint finance_vault_lines_contra_account_check
  check (contra_account is null or contra_account in
    ('opening_equity','accounts_payable','vendor_expense','transport_expense'));

create table public.finance_transport_payments (
  id uuid primary key default gen_random_uuid(),
  allocation_id uuid not null references public.finance_transport_allocations(id),
  source_vault_id uuid not null references public.finance_vaults(id),
  journal_id uuid not null unique references public.finance_vault_journals(id),
  amount_pesewas bigint not null check (amount_pesewas > 0),
  paid_on date not null,
  evidence_reference text not null check (length(btrim(evidence_reference)) between 4 and 200),
  proof_path text not null unique check (length(proof_path) between 42 and 160),
  idempotency_key uuid not null unique,
  recorded_at timestamptz not null default now(),
  recorded_by uuid not null references public.profiles(id)
);
create index finance_transport_payments_allocation_idx
  on public.finance_transport_payments(allocation_id,recorded_at);
create table public.finance_transport_payment_reversals (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null unique references public.finance_transport_payments(id),
  journal_id uuid not null unique references public.finance_vault_journals(id),
  evidence_reference text not null check (length(btrim(evidence_reference)) between 4 and 200),
  reason text not null check (length(btrim(reason)) between 8 and 500),
  recorded_at timestamptz not null default now(),
  recorded_by uuid not null references public.profiles(id)
);
alter table public.finance_transport_payments enable row level security;
alter table public.finance_transport_payment_reversals enable row level security;
revoke all on public.finance_transport_payments,
  public.finance_transport_payment_reversals from public,anon,authenticated;
grant select on public.finance_transport_payments,
  public.finance_transport_payment_reversals to authenticated;
create policy finance_transport_payments_treasury_read
  on public.finance_transport_payments for select to authenticated
  using ((select public.finance_can_view_treasury()));
create policy finance_transport_reversals_treasury_read
  on public.finance_transport_payment_reversals for select to authenticated
  using ((select public.finance_can_view_treasury()));
create trigger finance_transport_payment_immutable
  before update or delete on public.finance_transport_payments
  for each row execute function app_finance_private.block_vendor_payment_mutation();
create trigger finance_transport_reversal_immutable
  before update or delete on public.finance_transport_payment_reversals
  for each row execute function app_finance_private.block_vendor_payment_mutation();

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('finance-transport-proofs','finance-transport-proofs',false,5242880,
  array['application/pdf','image/jpeg','image/png']) on conflict(id) do nothing;
create policy finance_transport_proof_read on storage.objects for select to authenticated
  using (bucket_id='finance-transport-proofs' and (select public.finance_can_view_treasury())
    and exists(select 1 from public.finance_transport_allocations a
      where a.id::text=(storage.foldername(name))[1]));
create policy finance_transport_proof_insert on storage.objects for insert to authenticated
  with check (bucket_id='finance-transport-proofs'
    and storage.filename(name) ~ '^[0-9a-f-]{36}\.(pdf|jpg|jpeg|png)$'
    and exists(select 1 from public.finance_transport_allocations a
      join public.finance_transport_runs r on r.id=a.run_id
      join public.finance_role_assignments f on f.profile_id=(select auth.uid())
        and f.finance_role='finance_head' and f.revoked_at is null
      join public.profiles p on p.id=f.profile_id and p.active
      where a.id::text=(storage.foldername(name))[1] and r.status='approved'));
create policy finance_transport_proof_delete_unlinked on storage.objects for delete to authenticated
  using (bucket_id='finance-transport-proofs'
    and exists(select 1 from public.finance_role_assignments f
      join public.profiles p on p.id=f.profile_id and p.active
      where f.profile_id=(select auth.uid()) and f.finance_role='finance_head'
        and f.revoked_at is null)
    and not exists(select 1 from public.finance_transport_payments pay where pay.proof_path=name));

create or replace function public.finance_record_transport_payment(
  p_allocation_id uuid,p_vault_id uuid,p_amount_pesewas bigint,p_paid_on date,
  p_evidence_reference text,p_proof_path text,p_idempotency_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=app_finance_private.require_finance_head();
declare v_allocation public.finance_transport_allocations%rowtype;
declare v_run public.finance_transport_runs%rowtype;
declare v_vault public.finance_vaults%rowtype;
declare v_existing public.finance_transport_payments%rowtype;
declare v_paid bigint; v_balance numeric; v_journal uuid; v_id uuid;
begin
  if p_idempotency_key is null or p_allocation_id is null or p_vault_id is null
    or p_amount_pesewas is null or p_amount_pesewas <= 0
    or p_paid_on is null or p_paid_on > current_date
    or length(btrim(coalesce(p_evidence_reference,''))) not between 4 and 200
    or p_proof_path is null or p_proof_path !~
      ('^'||p_allocation_id::text||'/[0-9a-f-]{36}\.(pdf|jpg|jpeg|png)$') then
    raise exception 'Enter an approved allocation, vault, amount, payment date, reference and private proof.' using errcode='22023';
  end if;
  select * into v_existing from public.finance_transport_payments
    where idempotency_key=p_idempotency_key;
  if found then
    if v_existing.allocation_id<>p_allocation_id or v_existing.source_vault_id<>p_vault_id
      or v_existing.amount_pesewas<>p_amount_pesewas or v_existing.paid_on<>p_paid_on
      or v_existing.evidence_reference<>btrim(p_evidence_reference)
      or v_existing.proof_path<>p_proof_path then
      raise exception 'Payment key was reused for different details.' using errcode='22023';
    end if;
    return v_existing.id;
  end if;
  select * into v_allocation from public.finance_transport_allocations
    where id=p_allocation_id for update;
  if not found then raise exception 'Allocation not found.' using errcode='22023'; end if;
  select * into v_run from public.finance_transport_runs where id=v_allocation.run_id;
  if v_run.status<>'approved' or v_run.created_by=v_actor
    or p_paid_on < (v_run.reviewed_at at time zone 'Africa/Accra')::date then
    raise exception 'Use an approved schedule and an independent recorder after approval.' using errcode='42501';
  end if;
  select * into v_vault from public.finance_vaults where id=p_vault_id for update;
  if not found or not v_vault.active then
    raise exception 'Choose an active funding vault.' using errcode='22023';
  end if;
  select * into v_existing from public.finance_transport_payments
    where idempotency_key=p_idempotency_key;
  if found then
    if v_existing.allocation_id<>p_allocation_id or v_existing.source_vault_id<>p_vault_id
      or v_existing.amount_pesewas<>p_amount_pesewas or v_existing.paid_on<>p_paid_on
      or v_existing.evidence_reference<>btrim(p_evidence_reference)
      or v_existing.proof_path<>p_proof_path then
      raise exception 'Payment key was reused for different details.' using errcode='22023';
    end if;
    return v_existing.id;
  end if;
  select coalesce(sum(pay.amount_pesewas),0) into v_paid
    from public.finance_transport_payments pay where pay.allocation_id=p_allocation_id
      and not exists(select 1 from public.finance_transport_payment_reversals rev
        where rev.payment_id=pay.id);
  if v_paid+p_amount_pesewas>v_allocation.amount_pesewas then
    raise exception 'Payment exceeds the weekly outstanding amount.' using errcode='22023';
  end if;
  select coalesce(sum(case when side='debit' then amount else -amount end),0)
    into v_balance from public.finance_vault_lines where vault_id=p_vault_id;
  if v_balance < p_amount_pesewas::numeric/100 then
    raise exception 'Insufficient recorded vault balance.' using errcode='22023';
  end if;
  if not exists(select 1 from storage.objects where bucket_id='finance-transport-proofs'
      and name=p_proof_path)
    or exists(select 1 from public.finance_transport_payments where proof_path=p_proof_path) then
    raise exception 'Upload a new private payment proof for this allocation.' using errcode='22023';
  end if;
  insert into public.finance_vault_journals
    (kind,transport_allocation_id,source_vault_id,amount,evidence_reference,note,idempotency_key,posted_by)
  values ('transport_disbursement',p_allocation_id,p_vault_id,p_amount_pesewas::numeric/100,
    btrim(p_evidence_reference),'Confirmed transport payout with private proof',p_idempotency_key,v_actor)
  returning id into v_journal;
  insert into public.finance_vault_lines(journal_id,contra_account,side,amount)
    values(v_journal,'transport_expense','debit',p_amount_pesewas::numeric/100);
  insert into public.finance_vault_lines(journal_id,vault_id,side,amount)
    values(v_journal,p_vault_id,'credit',p_amount_pesewas::numeric/100);
  insert into public.finance_transport_payments
    (allocation_id,source_vault_id,journal_id,amount_pesewas,paid_on,
      evidence_reference,proof_path,idempotency_key,recorded_by)
  values (p_allocation_id,p_vault_id,v_journal,p_amount_pesewas,p_paid_on,
    btrim(p_evidence_reference),p_proof_path,p_idempotency_key,v_actor)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.finance_record_transport_payment(uuid,uuid,bigint,date,text,text,uuid)
  from public,anon;
grant execute on function public.finance_record_transport_payment(uuid,uuid,bigint,date,text,text,uuid)
  to authenticated;

create or replace function public.finance_reverse_transport_payment(
  p_payment_id uuid,p_evidence_reference text,p_reason text,p_idempotency_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=app_finance_private.require_manager();
declare v_payment public.finance_transport_payments%rowtype;
declare v_existing public.finance_transport_payment_reversals%rowtype;
declare v_journal uuid; v_id uuid;
begin
  if p_idempotency_key is null or length(btrim(coalesce(p_evidence_reference,''))) not between 4 and 200
    or length(btrim(coalesce(p_reason,''))) not between 8 and 500 then
    raise exception 'A unique key, evidence reference and reversal reason are required.' using errcode='22023';
  end if;
  select * into v_payment from public.finance_transport_payments where id=p_payment_id;
  if not found then raise exception 'Payment not found.' using errcode='22023'; end if;
  if v_payment.recorded_by=v_actor then
    raise exception 'The payment recorder cannot reverse it.' using errcode='42501';
  end if;
  perform 1 from public.finance_transport_allocations where id=v_payment.allocation_id for update;
  perform 1 from public.finance_vaults where id=v_payment.source_vault_id for update;
  select * into v_existing from public.finance_transport_payment_reversals
    where payment_id=p_payment_id;
  if found then
    if exists(select 1 from public.finance_vault_journals j where j.id=v_existing.journal_id
      and j.idempotency_key=p_idempotency_key
      and j.evidence_reference=btrim(p_evidence_reference)) then return v_existing.id; end if;
    raise exception 'This payment has already been reversed.' using errcode='22023';
  end if;
  insert into public.finance_vault_journals
    (kind,transport_allocation_id,source_vault_id,amount,evidence_reference,note,
      idempotency_key,reversal_of,posted_by)
  values ('transport_disbursement_reversal',v_payment.allocation_id,v_payment.source_vault_id,
    v_payment.amount_pesewas::numeric/100,btrim(p_evidence_reference),btrim(p_reason),
    p_idempotency_key,v_payment.journal_id,v_actor) returning id into v_journal;
  insert into public.finance_vault_lines(journal_id,vault_id,side,amount)
    values(v_journal,v_payment.source_vault_id,'debit',v_payment.amount_pesewas::numeric/100);
  insert into public.finance_vault_lines(journal_id,contra_account,side,amount)
    values(v_journal,'transport_expense','credit',v_payment.amount_pesewas::numeric/100);
  insert into public.finance_transport_payment_reversals
    (payment_id,journal_id,evidence_reference,reason,recorded_by)
  values(p_payment_id,v_journal,btrim(p_evidence_reference),btrim(p_reason),v_actor)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.finance_reverse_transport_payment(uuid,text,text,uuid) from public,anon;
grant execute on function public.finance_reverse_transport_payment(uuid,text,text,uuid) to authenticated;

create or replace function public.finance_my_transport_reconciliation(p_month date)
returns table(allocation_id uuid,payout_date date,amount_pesewas bigint,paid_pesewas bigint)
language sql stable security definer set search_path='' as $$
  select a.id,a.payout_date,a.amount_pesewas,
    coalesce((select sum(pay.amount_pesewas) from public.finance_transport_payments pay
      where pay.allocation_id=a.id and not exists(
        select 1 from public.finance_transport_payment_reversals rev where rev.payment_id=pay.id)),0)
  from public.finance_transport_allocations a
  join public.finance_transport_runs r on r.id=a.run_id
  join public.profiles p on p.id=a.profile_id
  where p.id=(select auth.uid()) and p.active and r.month=p_month and r.status='approved'
  order by a.payout_date;
$$;
revoke all on function public.finance_my_transport_reconciliation(date) from public,anon;
grant execute on function public.finance_my_transport_reconciliation(date) to authenticated;

