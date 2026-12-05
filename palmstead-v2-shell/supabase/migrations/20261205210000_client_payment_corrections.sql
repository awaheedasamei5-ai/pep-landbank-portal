-- Preserve payment history while allowing dated entries and controlled corrections.
-- A void is a reversal of the recorded client collection, never a row deletion.
alter table public.payments add column logged_by uuid references public.profiles(id);
alter table public.payments alter column logged_by set default auth.uid();
alter table public.payments add column voided_at timestamptz;
alter table public.payments add column voided_by uuid references public.profiles(id);
alter table public.payments add column void_reason text;
alter table public.payments add constraint payments_void_snapshot_check check (
  (status='voided' and voided_at is not null and voided_by is not null
    and length(btrim(void_reason)) between 8 and 500)
  or (status<>'voided' and voided_at is null and voided_by is null and void_reason is null));

create table public.finance_client_payment_corrections (
  id bigint generated always as identity primary key,
  payment_id uuid not null references public.payments(id),
  actor_id uuid not null references public.profiles(id),
  action text not null check(action in ('edited','voided')),
  reason text not null check(length(btrim(reason)) between 8 and 500),
  before_state jsonb not null,
  after_state jsonb not null,
  occurred_at timestamptz not null default now()
);
create index finance_client_payment_corrections_payment_idx
  on public.finance_client_payment_corrections(payment_id,occurred_at);
alter table public.finance_client_payment_corrections enable row level security;
revoke all on public.finance_client_payment_corrections from public,anon,authenticated;
grant select on public.finance_client_payment_corrections to authenticated;
create policy finance_client_payment_corrections_read
  on public.finance_client_payment_corrections for select to authenticated using (
    exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active
      and (p.role='manager' or exists(
        select 1 from public.payments pay where pay.id=payment_id and pay.logged_by=p.id))));

create or replace function public.finance_edit_client_payment(
  p_payment_id uuid,p_amount numeric,p_payment_date date,p_method text,
  p_reference text,p_note text,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_payment public.payments%rowtype;
  v_before jsonb; v_after jsonb;
begin
  if v_actor is null or not exists(select 1 from public.profiles p
    where p.id=v_actor and p.active) then
    raise exception 'Active staff access required.' using errcode='42501'; end if;
  if p_amount is null or p_amount<=0 or round(p_amount,2)<>p_amount
    or p_payment_date is null or p_payment_date>current_date
    or length(btrim(coalesce(p_method,''))) not between 2 and 80
    or length(btrim(coalesce(p_reason,''))) not between 8 and 500
    or length(coalesce(p_reference,''))>200 or length(coalesce(p_note,''))>2000 then
    raise exception 'Enter a valid date, amount, method and correction reason.' using errcode='22023'; end if;
  select * into v_payment from public.payments where id=p_payment_id for update;
  if not found or v_payment.status not in ('pending','needs_correction') then
    raise exception 'Only unapproved payments can be edited. Void and replace an approved error.' using errcode='22023'; end if;
  if v_payment.logged_by is distinct from v_actor and not exists(
    select 1 from public.profiles p where p.id=v_actor and p.active and p.role='manager') then
    raise exception 'Only the logger or Management can edit this entry.' using errcode='42501'; end if;
  v_before:=jsonb_build_object('amount',v_payment.amount,'payment_date',v_payment.payment_date,
    'payment_method',v_payment.payment_method,'reference_number',v_payment.reference_number,
    'note',v_payment.note,'status',v_payment.status);
  update public.payments set amount=p_amount,payment_date=p_payment_date,
    payment_method=btrim(p_method),reference_number=nullif(btrim(coalesce(p_reference,'')),''),
    note=nullif(btrim(coalesce(p_note,'')),''),status='pending',
    correction_reason=null,decided_by=null,decided_by_name=null,decided_at=null
    where id=p_payment_id;
  v_after:=jsonb_build_object('amount',p_amount,'payment_date',p_payment_date,
    'payment_method',btrim(p_method),'reference_number',nullif(btrim(coalesce(p_reference,'')),''),
    'note',nullif(btrim(coalesce(p_note,'')),''),'status','pending');
  insert into public.finance_client_payment_corrections
    (payment_id,actor_id,action,reason,before_state,after_state)
  values(p_payment_id,v_actor,'edited',btrim(p_reason),v_before,v_after);
end;
$$;
revoke all on function public.finance_edit_client_payment(uuid,numeric,date,text,text,text,text)
  from public,anon;
grant execute on function public.finance_edit_client_payment(uuid,numeric,date,text,text,text,text)
  to authenticated;

create or replace function public.finance_void_client_payment(p_payment_id uuid,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_payment public.payments%rowtype;
  v_lead public.leads%rowtype; v_paid numeric; v_balance numeric; v_pct numeric;
  v_threshold numeric; v_stage text; v_before jsonb;
begin
  if v_actor is null or not exists(select 1 from public.profiles p
    where p.id=v_actor and p.active and p.role='manager') then
    raise exception 'Management access required to void a payment.' using errcode='42501'; end if;
  if length(btrim(coalesce(p_reason,''))) not between 8 and 500 then
    raise exception 'Explain why the payment must be voided.' using errcode='22023'; end if;
  select * into v_payment from public.payments where id=p_payment_id for update;
  if not found or v_payment.status not in ('pending','needs_correction','declined','approved') then
    raise exception 'Payment is unavailable or already voided.' using errcode='22023'; end if;
  v_before:=jsonb_build_object('status',v_payment.status,'amount',v_payment.amount,
    'payment_date',v_payment.payment_date,'lead_id',v_payment.lead_id,
    'receipt_number',v_payment.receipt_number);
  if v_payment.status='approved' then
    if v_payment.lead_id is null then
      raise exception 'This legacy payment has no linked client; reconcile it before reversal.' using errcode='22023'; end if;
    select * into v_lead from public.leads where id=v_payment.lead_id for update;
    if not found or v_lead.grand_total is null then
      raise exception 'Linked client totals are unavailable; reconcile before reversal.' using errcode='22023'; end if;
    select coalesce(sum(amount),0) into v_paid from public.payments
      where lead_id=v_payment.lead_id and status='approved' and id<>p_payment_id;
    v_balance:=greatest(v_lead.grand_total-v_paid,0);
    v_pct:=case when v_lead.grand_total>0 then v_paid/v_lead.grand_total*100 else 0 end;
    select coalesce(allocation_threshold_pct,30) into v_threshold
      from public.app_config limit 1;
    if v_pct<coalesce(v_threshold,30) and exists(
      select 1 from public.allocation_requests where lead_id=v_payment.lead_id
        and status not in ('Cancelled','Declined','Rejected')) then
      raise exception 'This payment affects an active plot allocation. Resolve the allocation first.'
        using errcode='23514'; end if;
    v_stage:=case when v_lead.grand_total<=0 then '1' when v_pct>=100 then '4'
      when v_pct>=70 then '3' when v_pct>=30 then '2B'
      when v_pct>0 then '2A' else '1' end;
  end if;
  update public.payments set status='voided',voided_at=now(),voided_by=v_actor,
    void_reason=btrim(p_reason) where id=p_payment_id;
  if v_payment.status='approved' then
    -- The existing payment trigger reviews active/paused plans. Completed
    -- plans need the same hold before a replacement payment is considered.
    update public.finance_monthly_payment_schedules
      set status='review_required',sms_reminders_enabled=false,updated_at=now()
      where lead_id=v_payment.lead_id and status='completed';
    update public.leads set amt_paid=v_paid,balance=v_balance,stage=v_stage
      where id=v_payment.lead_id;
  end if;
  insert into public.finance_client_payment_corrections
    (payment_id,actor_id,action,reason,before_state,after_state)
  values(p_payment_id,v_actor,'voided',btrim(p_reason),v_before,
    jsonb_build_object('status','voided','remaining_client_paid',v_paid,
      'remaining_client_balance',v_balance));
  perform public.record_audit_event('audit','payment.voided','warning','payment',
    p_payment_id::text,'Management voided a client payment',
    jsonb_build_object('reason',btrim(p_reason),'previousStatus',v_payment.status,
      'amount',v_payment.amount,'leadId',v_payment.lead_id));
end;
$$;
revoke all on function public.finance_void_client_payment(uuid,text) from public,anon;
grant execute on function public.finance_void_client_payment(uuid,text) to authenticated;

