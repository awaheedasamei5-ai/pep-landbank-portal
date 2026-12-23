-- Bind Finance approval to the exact pending payment displayed to Management.
-- The checked row remains locked while the existing posting routine runs.
create or replace function public.finance_approve_client_payment_checked(
  p_payment_id uuid, p_expected jsonb, p_voided_payment_id uuid
) returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_payment public.payments%rowtype;
  v_current jsonb;
begin
  if auth.uid() is null or public.my_role() is distinct from 'manager' then
    raise exception 'Management access required.' using errcode='42501';
  end if;
  select * into v_payment from public.payments where id=p_payment_id for update;
  if not found or v_payment.status <> 'pending' then
    raise exception 'Payment changed. Check its current status before approving.' using errcode='40001';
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
    raise exception 'Payment changed. Check its current status before approving.' using errcode='40001';
  end if;
  if p_voided_payment_id is null then
    return public.approve_payment(p_payment_id);
  end if;
  return public.finance_approve_corrected_client_payment(p_payment_id, p_voided_payment_id);
end;
$function$;
revoke all on function public.finance_approve_client_payment_checked(uuid,jsonb,uuid) from public, anon, authenticated, service_role;
grant execute on function public.finance_approve_client_payment_checked(uuid,jsonb,uuid) to authenticated, service_role;
