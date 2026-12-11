-- Re-submission must be by the original logger or Management, and any
-- corrected details require a new review of the attached proof.
create or replace function public.resubmit_payment(
  p_payment_id uuid,
  p_amount numeric,
  p_payment_method text default null,
  p_note text default null,
  p_receipt_proof_path text default null
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_payment public.payments%rowtype;
  v_lead_name text;
  v_caller_key text;
  v_caller_name text;
  v_audit_id bigint;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active
  ) then
    raise exception 'Active staff access required.' using errcode = '42501';
  end if;

  select * into v_payment from public.payments
  where id = p_payment_id for update;
  if not found or v_payment.status <> 'needs_correction' then
    raise exception 'Payment does not need correction.' using errcode = '22023';
  end if;
  if public.my_role() is distinct from 'manager' and (
    v_payment.logged_by is distinct from auth.uid()
    or not public.has_permission('payments.log')
  ) then
    raise exception 'Only the payment logger or Management can resubmit it.'
      using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 or round(p_amount, 2) <> p_amount
    or length(coalesce(p_payment_method, '')) > 80
    or (p_payment_method is not null and length(btrim(p_payment_method)) < 2)
    or length(coalesce(p_note, '')) > 2000 then
    raise exception 'Enter a valid amount, payment method and note.'
      using errcode = '22023';
  end if;
  -- Proof paths are attached only through finance_attach_client_payment_proof,
  -- which checks Storage and records the payment-to-object association.
  if p_receipt_proof_path is not null and
    p_receipt_proof_path is distinct from v_payment.receipt_proof_path then
    raise exception 'Attach the new proof through the payment evidence action.'
      using errcode = '22023';
  end if;

  v_caller_key := public.my_key();
  select name into v_caller_name from public.profiles where id = auth.uid();
  select name into v_lead_name from public.leads where id = v_payment.lead_id;

  update public.payments
  set amount = p_amount,
      payment_method = coalesce(btrim(p_payment_method), payment_method),
      note = coalesce(p_note, note),
      status = 'pending',
      decided_by = null,
      decided_by_name = null,
      decided_at = null,
      proof_review_status = 'unreviewed',
      proof_reviewed_by = null,
      proof_reviewed_at = null,
      proof_review_note = null
  where id = p_payment_id;

  insert into public.activity_log(agent_key, agent_name, client, action, detail, lead_id)
  values (
    v_caller_key, v_caller_name, coalesce(v_lead_name, v_payment.client_name),
    'Payment resubmitted',
    'GHS ' || p_amount || ' resubmitted by ' || v_caller_name || ' for Management review',
    v_payment.lead_id
  );
  v_audit_id := public.record_audit_event(
    'audit', 'payment.resubmitted', 'info', 'payment', p_payment_id::text,
    v_caller_name || ' resubmitted GHS ' || p_amount || ' for ' ||
      coalesce(v_lead_name, v_payment.client_name) || ' after correction',
    jsonb_build_object(
      'leadId', v_payment.lead_id,
      'priorAmount', v_payment.amount,
      'newAmount', p_amount,
      'correctionReason', v_payment.correction_reason,
      'proofReviewReset', true
    )
  );
  return jsonb_build_object('ok', true, 'payment_id', p_payment_id, 'audit_id', v_audit_id);
end;
$function$;

