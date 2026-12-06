-- A lead can be reassigned. Payment access follows the lead's current owner,
-- not the agent key captured when an older payment was logged.
drop policy if exists payments_sel on public.payments;
create policy payments_sel on public.payments for select to authenticated using (
  public.has_permission('payments.view_all') or exists(
    select 1 from public.leads l
    where l.id=lead_id and l.agent_key=public.my_key()));

drop policy if exists finance_client_payment_proofs_read on public.finance_client_payment_proofs;
create policy finance_client_payment_proofs_read
  on public.finance_client_payment_proofs for select to authenticated using (
    public.has_permission('payments.view_all') or exists(
      select 1 from public.payments p join public.leads l on l.id=p.lead_id
      where p.id=payment_id and l.agent_key=public.my_key()));

drop policy if exists payment_proofs_ins on storage.objects;
drop policy if exists payment_proofs_sel on storage.objects;
create policy payment_proofs_ins on storage.objects for insert to authenticated
  with check (bucket_id='payment-proofs' and public.has_permission('payments.manage')
    and (storage.foldername(name))[1]=public.my_key()
    and exists(select 1 from public.payments p
      join public.leads l on l.id=p.lead_id
      where p.id::text=(storage.foldername(name))[2]
        and p.status in ('pending','needs_correction')
        and (p.logged_by=auth.uid() or public.my_role()='manager')
        and (l.agent_key=public.my_key() or public.has_permission('payments.view_all'))));
create policy payment_proofs_sel on storage.objects for select to authenticated
  using (bucket_id='payment-proofs' and exists(
    select 1 from public.finance_client_payment_proofs e
    join public.payments p on p.id=e.payment_id
    join public.leads l on l.id=p.lead_id
    where e.object_path=name and
      (l.agent_key=public.my_key() or public.has_permission('payments.view_all'))));

-- Reassignment of a pending client's deal demands a fresh entry under the
-- current owner. Otherwise the old agent would receive allocation messages.
create or replace function public.finance_client_payment_integrity_guard()
returns trigger language plpgsql set search_path='' as $$
begin
  if old.lead_id is distinct from new.lead_id
    or old.agent_key is distinct from new.agent_key
    or old.client_name is distinct from new.client_name
    or old.logged_by is distinct from new.logged_by then
    raise exception 'Payment client and owner cannot be changed.' using errcode='23514'; end if;
  if old.amount is distinct from new.amount
    or old.payment_date is distinct from new.payment_date
    or old.payment_method is distinct from new.payment_method
    or old.reference_number is distinct from new.reference_number then
    new.proof_review_status:='unreviewed';
    new.proof_reviewed_by:=null; new.proof_reviewed_at:=null; new.proof_review_note:=null;
  end if;
  if new.status='approved' and old.status is distinct from 'approved' then
    if not exists(select 1 from public.leads l where l.id=new.lead_id
      and l.agent_key=new.agent_key and l.deleted_at is null) then
      raise exception 'Client ownership changed. Void this pending entry and log it under the current owner.'
        using errcode='23514'; end if;
    if new.receipt_proof_path is null or new.proof_review_status<>'matched'
      or not exists(select 1 from public.finance_client_payment_proofs e
        join storage.objects o on o.bucket_id='payment-proofs' and o.name=e.object_path
        where e.payment_id=new.id and e.object_path=new.receipt_proof_path) then
      raise exception 'Verify the client payment evidence before approval.'
        using errcode='23514'; end if;
  end if;
  if new.receipt_number is distinct from old.receipt_number and new.status<>'approved' then
    raise exception 'Only an approved payment may receive a company receipt.'
      using errcode='23514'; end if;
  return new;
end;
$$;

