-- Client-provided bank/mobile-money evidence is private and never an automatic
-- confirmation that funds settled. New payments require recorded review.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('payment-proofs','payment-proofs',false,5242880,
  array['image/jpeg','image/png','application/pdf'])
on conflict (id) do update set public=false,file_size_limit=5242880,
  allowed_mime_types=excluded.allowed_mime_types;

alter table public.payments
  add column proof_review_status text not null default 'unreviewed'
    check (proof_review_status in ('unreviewed','matched','rejected')),
  add column proof_reviewed_by uuid references public.profiles(id),
  add column proof_reviewed_at timestamptz,
  add column proof_review_note text;

create table public.finance_client_payment_proofs (
  id bigint generated always as identity primary key,
  payment_id uuid not null references public.payments(id),
  object_path text not null unique,
  uploaded_by uuid not null references public.profiles(id),
  uploaded_at timestamptz not null default now()
);
create index finance_client_payment_proofs_payment_idx
  on public.finance_client_payment_proofs(payment_id,uploaded_at);
alter table public.finance_client_payment_proofs enable row level security;
revoke all on public.finance_client_payment_proofs from public,anon,authenticated;
grant select on public.finance_client_payment_proofs to authenticated;
create policy finance_client_payment_proofs_read
  on public.finance_client_payment_proofs for select to authenticated using (
    exists (select 1 from public.payments p where p.id=payment_id
      and (p.agent_key=public.my_key() or public.has_permission('payments.view_all'))));

-- Browser roles may read allowed rows, but every mutation goes through a
-- narrow RPC. This also disables a direct status, owner, amount or proof edit.
revoke insert,update,delete on public.payments from public,anon,authenticated;
drop policy if exists payments_ins on public.payments;
drop policy if exists payments_upd on public.payments;
drop policy if exists payments_del on public.payments;

create or replace function public.finance_log_client_payment(
  p_lead_id uuid,p_amount numeric,p_payment_date date,p_method text,
  p_reference text default null,p_note text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_lead public.leads%rowtype; v_id uuid;
begin
  if v_actor is null or not public.has_permission('payments.manage') then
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
revoke all on function public.finance_log_client_payment(uuid,numeric,date,text,text,text)
  from public,anon;
grant execute on function public.finance_log_client_payment(uuid,numeric,date,text,text,text)
  to authenticated;

drop policy if exists payment_proofs_ins on storage.objects;
drop policy if exists payment_proofs_sel on storage.objects;
create policy payment_proofs_ins on storage.objects for insert to authenticated
  with check (bucket_id='payment-proofs' and public.has_permission('payments.manage')
    and (storage.foldername(name))[1]=public.my_key()
    and exists(select 1 from public.payments p
      where p.id::text=(storage.foldername(name))[2]
        and p.status in ('pending','needs_correction')
        and (p.logged_by=auth.uid() or public.my_role()='manager')));
create policy payment_proofs_sel on storage.objects for select to authenticated
  using (bucket_id='payment-proofs' and exists(
    select 1 from public.finance_client_payment_proofs e
    join public.payments p on p.id=e.payment_id
    where e.object_path=name and
      (p.agent_key=public.my_key() or public.has_permission('payments.view_all'))));

create or replace function public.finance_attach_client_payment_proof(
  p_payment_id uuid,p_object_path text)
returns void language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_payment public.payments%rowtype;
begin
  if v_actor is null or not public.has_permission('payments.manage') then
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
revoke all on function public.finance_attach_client_payment_proof(uuid,text)
  from public,anon;
grant execute on function public.finance_attach_client_payment_proof(uuid,text)
  to authenticated;

create or replace function public.finance_review_client_payment_proof(
  p_payment_id uuid,p_match boolean,p_note text)
returns void language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_payment public.payments%rowtype;
begin
  if v_actor is null or public.my_role()<>'manager' then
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
$$;
revoke all on function public.finance_review_client_payment_proof(uuid,boolean,text)
  from public,anon;
grant execute on function public.finance_review_client_payment_proof(uuid,boolean,text)
  to authenticated;

-- This guard also protects existing approval RPCs and future callers.
create or replace function public.finance_client_payment_integrity_guard()
returns trigger language plpgsql set search_path='' as $$
begin
  if old.lead_id is distinct from new.lead_id
    or old.agent_key is distinct from new.agent_key
    or old.client_name is distinct from new.client_name
    or old.logged_by is distinct from new.logged_by then
    raise exception 'Payment client and owner cannot be changed.' using errcode='23514'; end if;
  if old.amount is distinct from new.amount
    or old.payment_date is distinct from new.payment_date
    or old.payment_method is distinct from new.payment_method
    or old.reference_number is distinct from new.reference_number then
    new.proof_review_status:='unreviewed';
    new.proof_reviewed_by:=null; new.proof_reviewed_at:=null; new.proof_review_note:=null;
  end if;
  if new.status='approved' and old.status is distinct from 'approved'
    and (new.receipt_proof_path is null or new.proof_review_status<>'matched'
      or not exists(select 1 from public.finance_client_payment_proofs e
        join storage.objects o on o.bucket_id='payment-proofs' and o.name=e.object_path
        where e.payment_id=new.id and e.object_path=new.receipt_proof_path)) then
    raise exception 'Verify the client payment evidence before approval.'
      using errcode='23514'; end if;
  if new.receipt_number is distinct from old.receipt_number and new.status<>'approved' then
    raise exception 'Only an approved payment may receive a company receipt.'
      using errcode='23514'; end if;
  return new;
end;
$$;
create trigger finance_client_payment_integrity_guard
  before update on public.payments for each row
  execute function public.finance_client_payment_integrity_guard();

