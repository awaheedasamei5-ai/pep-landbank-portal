-- Review only the evidence and payment facts displayed to Management.
-- The lock is retained through the existing audited review routine.
create or replace function public.finance_review_client_payment_proof_checked(
  p_payment_id uuid, p_match boolean, p_note text, p_expected jsonb
) returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_payment public.payments%rowtype;
  v_current jsonb;
begin
  if v_actor is null or public.my_role() is distinct from 'manager' then
    raise exception 'Management review required.' using errcode='42501';
  end if;
  select * into v_payment from public.payments where id=p_payment_id for update;
  if not found or v_payment.status <> 'pending' or v_payment.receipt_proof_path is null then
    raise exception 'Payment or proof changed. Close this review and open the current entry.' using errcode='40001';
  end if;
  v_current := jsonb_build_object(
    'leadId', v_payment.lead_id,
    'agentKey', v_payment.agent_key,
    'clientName', v_payment.client_name,
    'amount', v_payment.amount,
    'paymentMethod', v_payment.payment_method,
    'paymentDate', v_payment.payment_date,
    'referenceNumber', v_payment.reference_number,
    'note', v_payment.note,
    'receiptProofPath', v_payment.receipt_proof_path,
    'proofReviewStatus', v_payment.proof_review_status,
    'proofReviewNote', v_payment.proof_review_note
  );
  if p_expected is distinct from v_current then
    raise exception 'Payment or proof changed. Close this review and open the current entry.' using errcode='40001';
  end if;
  perform public.finance_review_client_payment_proof(p_payment_id, p_match, p_note);
end;
$function$;
revoke all on function public.finance_review_client_payment_proof_checked(uuid,boolean,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.finance_review_client_payment_proof_checked(uuid,boolean,text,jsonb) to authenticated, service_role;
