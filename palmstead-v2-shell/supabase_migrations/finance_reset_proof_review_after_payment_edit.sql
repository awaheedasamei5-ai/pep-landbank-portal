-- A receipt review applies to the amount, date, method, reference and notes
-- that Management inspected. Editing any of them invalidates that decision.
create or replace function public.finance_edit_client_payment(
  p_payment_id uuid, p_amount numeric, p_payment_date date, p_method text,
  p_reference text, p_note text, p_reason text
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_payment public.payments%rowtype;
  v_before jsonb;
  v_after jsonb;
begin
  if v_actor is null or not exists (
    select 1 from public.profiles p where p.id = v_actor and p.active
  ) then
    raise exception 'Active staff access required.' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 or round(p_amount, 2) <> p_amount
    or p_payment_date is null or p_payment_date > current_date
    or length(btrim(coalesce(p_method, ''))) not between 2 and 80
    or length(btrim(coalesce(p_reason, ''))) not between 8 and 500
    or length(coalesce(p_reference, '')) > 200
    or length(coalesce(p_note, '')) > 2000 then
    raise exception 'Enter a valid date, amount, method and correction reason.' using errcode = '22023';
  end if;

  select * into v_payment from public.payments
  where id = p_payment_id for update;
  if not found or v_payment.status not in ('pending', 'needs_correction') then
    raise exception 'Only unapproved payments can be edited. Void and replace an approved error.' using errcode = '22023';
  end if;
  if v_payment.logged_by is distinct from v_actor and not exists (
    select 1 from public.profiles p
    where p.id = v_actor and p.active and p.role = 'manager'
  ) then
    raise exception 'Only the logger or Management can edit this entry.' using errcode = '42501';
  end if;

  v_before := jsonb_build_object(
    'amount', v_payment.amount, 'payment_date', v_payment.payment_date,
    'payment_method', v_payment.payment_method,
    'reference_number', v_payment.reference_number,
    'note', v_payment.note, 'status', v_payment.status,
    'proof_review_status', v_payment.proof_review_status
  );
  update public.payments
  set amount = p_amount,
      payment_date = p_payment_date,
      payment_method = btrim(p_method),
      reference_number = nullif(btrim(coalesce(p_reference, '')), ''),
      note = nullif(btrim(coalesce(p_note, '')), ''),
      status = 'pending',
      correction_reason = null,
      decided_by = null,
      decided_by_name = null,
      decided_at = null,
      proof_review_status = 'unreviewed',
      proof_reviewed_by = null,
      proof_reviewed_at = null,
      proof_review_note = null
  where id = p_payment_id;

  v_after := jsonb_build_object(
    'amount', p_amount, 'payment_date', p_payment_date,
    'payment_method', btrim(p_method),
    'reference_number', nullif(btrim(coalesce(p_reference, '')), ''),
    'note', nullif(btrim(coalesce(p_note, '')), ''),
    'status', 'pending', 'proof_review_status', 'unreviewed'
  );
  insert into public.finance_client_payment_corrections
    (payment_id, actor_id, action, reason, before_state, after_state)
  values (p_payment_id, v_actor, 'edited', btrim(p_reason), v_before, v_after);
end;
$function$;

