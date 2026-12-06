-- Staff can submit evidence for their own clients. Review, approval and
-- company-wide ledger access remain separate Management permissions.
insert into public.permissions (key,label,description) values
  ('payments.log','Log client payments','Submit a pending payment with original evidence for an assigned client.')
on conflict (key) do nothing;
insert into public.role_permissions (role,permission_key) values
  ('agent','payments.log'),('manager','payments.log')
on conflict do nothing;

-- Keep existing named finance staff grants to payments.manage functional.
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
      and not public.has_permission('payments.view_all')) then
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

drop policy if exists payment_proofs_ins on storage.objects;
create policy payment_proofs_ins on storage.objects for insert to authenticated
  with check (bucket_id='payment-proofs'
    and (public.has_permission('payments.log') or public.has_permission('payments.manage'))
    and (storage.foldername(name))[1]=public.my_key()
    and exists(select 1 from public.payments p
      where p.id::text=(storage.foldername(name))[2]
        and p.status in ('pending','needs_correction')
        and (p.logged_by=auth.uid() or public.my_role()='manager')));

create or replace function public.finance_attach_client_payment_proof(
  p_payment_id uuid,p_object_path text)
returns void language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_payment public.payments%rowtype;
begin
  if v_actor is null or not (public.has_permission('payments.log') or public.has_permission('payments.manage')) then
    raise exception 'Payment access required.' using errcode='42501'; end if;
  select * into v_payment from public.payments where id=p_payment_id for update;
  if not found or v_payment.status not in ('pending','needs_correction')
    or (v_payment.logged_by is distinct from v_actor and public.my_role()<>'manager') then
    raise exception 'This payment cannot accept evidence.' using errcode='42501'; end if;
  if p_object_path is null or
    split_part(p_object_path,'/',1)<>public.my_key() or
    split_part(p_object_path,'/',2)<>p_payment_id::text or
    p_object_path !~ '^[^/]+/[0-9a-f-]{36}/[0-9a-f-]{36}[.](pdf|png|jpg|jpeg)$'
    or not exists(select 1 from storage.objects o
      where o.bucket_id='payment-proofs' and o.name=p_object_path) then
    raise exception 'Uploaded payment evidence was not found.' using errcode='22023'; end if;
  insert into public.finance_client_payment_proofs(payment_id,object_path,uploaded_by)
    values(p_payment_id,p_object_path,v_actor);
  update public.payments set receipt_proof_path=p_object_path,
    proof_review_status='unreviewed',proof_reviewed_by=null,
    proof_reviewed_at=null,proof_review_note=null where id=p_payment_id;
  perform public.record_audit_event('audit','payment.proof_attached','info',
    'payment',p_payment_id::text,'Client payment evidence attached',
    jsonb_build_object('objectPath',p_object_path,'uploadedBy',v_actor));
end;
$$;

