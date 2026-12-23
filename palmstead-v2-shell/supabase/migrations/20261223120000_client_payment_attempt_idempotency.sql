-- A browser retry of the same client collection must return the original row.
-- The old six-argument RPC stays available until all active V2 clients use v2.
alter table public.payments add column client_request_id uuid;
create unique index payments_actor_request_unique
  on public.payments(logged_by,client_request_id)
  where client_request_id is not null;

create function public.finance_client_payment_request_guard()
returns trigger language plpgsql set search_path='' as $$
begin
  if old.client_request_id is distinct from new.client_request_id then
    raise exception 'Payment request identity cannot be changed.' using errcode='23514';
  end if;
  return new;
end;
$$;
create trigger finance_client_payment_request_guard
  before update on public.payments for each row
  execute function public.finance_client_payment_request_guard();

create function public.finance_log_client_payment_v2(
  p_request_id uuid,p_lead_id uuid,p_amount numeric,p_payment_date date,
  p_method text,p_reference text default null,p_note text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_lead public.leads%rowtype;
  v_existing public.payments%rowtype; v_id uuid;
  v_method text:=btrim(coalesce(p_method,''));
  v_reference text:=nullif(btrim(coalesce(p_reference,'')),'');
  v_note text:=nullif(btrim(coalesce(p_note,'')),'');
begin
  if v_actor is null or not (public.has_permission('payments.log') or public.has_permission('payments.manage')) then
    raise exception 'Payment logging access required.' using errcode='42501'; end if;
  if p_request_id is null or p_amount is null or p_amount<=0 or round(p_amount,2)<>p_amount
    or p_payment_date is null or p_payment_date>current_date
    or length(v_method) not between 2 and 80
    or length(coalesce(p_reference,''))>200 or length(coalesce(p_note,''))>2000 then
    raise exception 'Enter a valid request, date, amount and payment method.' using errcode='22023'; end if;
  select * into v_lead from public.leads where id=p_lead_id and deleted_at is null;
  if not found or (v_lead.agent_key<>public.my_key()
      and not (public.has_permission('payments.manage') and public.has_permission('payments.view_all'))) then
    raise exception 'Client is unavailable for this payment.' using errcode='42501'; end if;

  insert into public.payments
    (client_request_id,lead_id,agent_key,client_name,amount,payment_date,
     payment_method,reference_number,note,status,logged_by)
  values (p_request_id,v_lead.id,v_lead.agent_key,v_lead.name,p_amount,p_payment_date,
    v_method,v_reference,v_note,'pending',v_actor)
  on conflict (logged_by,client_request_id) where client_request_id is not null do nothing
  returning id into v_id;
  if v_id is not null then
    return jsonb_build_object('payment_id',v_id,'created',true,'status','pending','has_proof',false);
  end if;

  select * into v_existing from public.payments
    where logged_by=v_actor and client_request_id=p_request_id for update;
  if not found then
    raise exception 'Payment attempt could not be confirmed. Check the ledger.' using errcode='40001'; end if;
  if v_existing.lead_id is distinct from v_lead.id
    or v_existing.amount is distinct from p_amount
    or v_existing.payment_date is distinct from p_payment_date
    or v_existing.payment_method is distinct from v_method
    or v_existing.reference_number is distinct from v_reference
    or v_existing.note is distinct from v_note then
    raise exception 'This request ID belongs to different payment details.' using errcode='22023'; end if;
  return jsonb_build_object('payment_id',v_existing.id,'created',false,
    'status',v_existing.status,'has_proof',v_existing.receipt_proof_path is not null);
end;
$$;
revoke all on function public.finance_log_client_payment_v2(uuid,uuid,numeric,date,text,text,text)
  from public,anon;
grant execute on function public.finance_log_client_payment_v2(uuid,uuid,numeric,date,text,text,text)
  to authenticated;
