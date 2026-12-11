-- Require an active Management profile for an independent evidence review.
CREATE OR REPLACE FUNCTION public.finance_review_client_payment_proof(p_payment_id uuid, p_match boolean, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid:=auth.uid(); v_payment public.payments%rowtype;
begin
  if v_actor is null or public.my_role() is distinct from 'manager' then
    raise exception 'Management review required.' using errcode='42501'; end if;
  if length(btrim(coalesce(p_note,''))) not between 12 and 1000 then
    raise exception 'Record how the transaction was verified.' using errcode='22023'; end if;
  select * into v_payment from public.payments where id=p_payment_id for update;
  if not found or v_payment.status<>'pending' or v_payment.receipt_proof_path is null
    or not exists(select 1 from public.finance_client_payment_proofs e
      join storage.objects o on o.bucket_id='payment-proofs' and o.name=e.object_path
      where e.payment_id=p_payment_id and e.object_path=v_payment.receipt_proof_path) then
    raise exception 'A pending payment with attached original evidence is required.'
      using errcode='22023'; end if;
  update public.payments set proof_review_status=case when p_match then 'matched' else 'rejected' end,
    proof_reviewed_by=v_actor,proof_reviewed_at=now(),proof_review_note=btrim(p_note)
    where id=p_payment_id;
  perform public.record_audit_event('audit','payment.proof_reviewed','info',
    'payment',p_payment_id::text,'Client payment evidence reviewed',
    jsonb_build_object('matched',p_match,'note',btrim(p_note),'reviewedBy',v_actor));
end;
$function$;

-- Apply the resubmission RPC's logger and permission checks at the status trigger.
CREATE OR REPLACE FUNCTION public.prevent_non_manager_payment_approval()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if OLD.status is distinct from NEW.status and public.my_role() <> 'manager' then
    if (old.status = 'needs_correction' and new.status = 'pending'
        and old.logged_by = auth.uid() and public.has_permission('payments.log')) is not true then
      raise exception 'Only Management can approve or decline a payment';
    end if;
  end if;
  return NEW;
end;
$function$;
