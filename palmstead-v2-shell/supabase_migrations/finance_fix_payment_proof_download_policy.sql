-- V2 Finance: allow authorized users to read the proof linked to a payment.
-- The previous policy compared the proof path to leads.name instead of the
-- storage object's name, so even authorized downloads failed.
drop policy if exists payment_proofs_sel on storage.objects;
create policy payment_proofs_sel on storage.objects
  for select to authenticated
  using (
    bucket_id = 'payment-proofs'
    and exists (
      select 1
      from public.finance_client_payment_proofs evidence
      join public.payments payment on payment.id = evidence.payment_id
      join public.leads lead on lead.id = payment.lead_id
      where evidence.object_path = storage.objects.name
        and (
          lead.agent_key = public.my_key()
          or public.has_permission('payments.view_all')
        )
    )
  );
