-- A broad read grant alone must never authorize logging a payment for
-- another person's client. Finance staff need both manage and view_all.
create or replace function public.finance_log_client_payment(
  p_lead_id uuid,p_amount numeric,p_payment_date date,p_method text,
  p_reference text default null,p_note text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_lead public.leads%rowtype; v_id uuid;
begin
  if v_actor is null or not (public.has_permission('payments.log') or public.has_permission('payments.manage')) then
    raise exception 'Payment logging access required.' using errcode='42501'; end if;
  if p_amount is null or p_amount<=0 or round(p_amount,2)<>p_amount
    or p_payment_date is null or p_payment_date>current_date
    or length(btrim(coalesce(p_method,''))) not between 2 and 80
    or length(coalesce(p_reference,''))>200 or length(coalesce(p_note,''))>2000 then
    raise exception 'Enter a valid date, amount and payment method.' using errcode='22023'; end if;
  select * into v_lead from public.leads where id=p_lead_id and deleted_at is null;
  if not found or (v_lead.agent_key<>public.my_key()
      and not (public.has_permission('payments.manage') and public.has_permission('payments.view_all'))) then
    raise exception 'Client is unavailable for this payment.' using errcode='42501'; end if;
  insert into public.payments
    (lead_id,agent_key,client_name,amount,payment_date,payment_method,
     reference_number,note,status,logged_by)
  values (v_lead.id,v_lead.agent_key,v_lead.name,p_amount,p_payment_date,
    btrim(p_method),nullif(btrim(coalesce(p_reference,'')),''),
    nullif(btrim(coalesce(p_note,'')),''),'pending',v_actor)
  returning id into v_id;
  return v_id;
end;
$$;

