-- Refuse a pending edit or reversal if its displayed payment has since changed.
-- Use the existing correction routines under the same payment row lock.
create or replace function public.finance_correct_client_payment_checked(
  p_payment_id uuid, p_operation text, p_expected jsonb,
  p_amount numeric, p_payment_date date, p_method text,
  p_reference text, p_note text, p_reason text
) returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_role text;
  v_payment public.payments%rowtype;
  v_current jsonb;
begin
  select p.role into v_role from public.profiles p where p.id=v_actor and p.active;
  if v_actor is null or not found then
    raise exception 'Active staff access required.' using errcode='42501';
  end if;
  if p_operation is null or p_operation not in ('edit','void','void-allocation') then
    raise exception 'Invalid payment correction action.' using errcode='22023';
  end if;
  if p_operation <> 'edit' and v_role is distinct from 'manager' then
    raise exception 'Management access required to void a payment.' using errcode='42501';
  end if;
  select * into v_payment from public.payments where id=p_payment_id for update;
  if not found or (v_role is distinct from 'manager' and v_payment.logged_by is distinct from v_actor) then
    raise exception 'Payment is unavailable or not accessible.' using errcode='42501';
  end if;
  v_current := jsonb_build_object(
    'leadId', v_payment.lead_id,
    'agentKey', v_payment.agent_key,
    'clientName', v_payment.client_name,
    'loggedBy', v_payment.logged_by,
    'status', v_payment.status,
    'amount', v_payment.amount,
    'paymentMethod', v_payment.payment_method,
    'paymentDate', v_payment.payment_date,
    'referenceNumber', v_payment.reference_number,
    'note', v_payment.note,
    'receiptNumber', v_payment.receipt_number,
    'receiptProofPath', v_payment.receipt_proof_path,
    'proofReviewStatus', v_payment.proof_review_status,
    'proofReviewNote', v_payment.proof_review_note,
    'correctionReason', v_payment.correction_reason
  );
  if p_expected is distinct from v_current then
    raise exception 'Payment changed. Close this correction and reopen the current entry.' using errcode='40001';
  end if;
  if p_operation = 'edit' then
    perform public.finance_edit_client_payment(p_payment_id,p_amount,p_payment_date,p_method,p_reference,p_note,p_reason);
  elsif p_operation = 'void-allocation' then
    perform public.finance_void_payment_for_allocation_correction(p_payment_id,p_reason);
  else
    perform public.finance_void_client_payment(p_payment_id,p_reason);
  end if;
end;
$function$;
revoke all on function public.finance_correct_client_payment_checked(uuid,text,jsonb,numeric,date,text,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.finance_correct_client_payment_checked(uuid,text,jsonb,numeric,date,text,text,text,text) to authenticated, service_role;
