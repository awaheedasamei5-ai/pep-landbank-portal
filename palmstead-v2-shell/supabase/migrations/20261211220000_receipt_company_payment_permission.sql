-- Follow the active company-wide Payments permission for stored receipts.
alter policy payment_receipts_sel_staff on storage.objects
  using (bucket_id = 'payment-receipts' and (select public.has_permission('payments.view_all')));

alter policy payment_receipts_ins on storage.objects
  with check (bucket_id = 'payment-receipts' and (select public.has_permission('payments.view_all')));

alter policy receipt_share_links_staff_all on public.receipt_share_links
  using ((select public.has_permission('payments.view_all')))
  with check ((select public.has_permission('payments.view_all')));

-- Keep the assigned-agent and matching-client paths for receipt generation.
CREATE OR REPLACE FUNCTION public.ensure_receipt_number(p_payment_id uuid, p_channel text DEFAULT 'download'::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_number text;
  v_seq bigint;
  v_actor_kind text;
  v_actor_key text;
  v_actor_name text;
  v_authorized boolean;
begin
  select
    (p.agent_key = my_key() or has_permission('payments.view_all'))
    or (
      p.status = 'approved'
      and my_client_contact_digits() is not null
      and exists (
        select 1 from public.leads l
        where l.id = p.lead_id
          and right(regexp_replace(l.contact,'[^0-9]','','g'),9) = my_client_contact_digits()
          and lower(trim(l.name)) = my_client_name()
      )
    )
  into v_authorized
  from public.payments p
  where p.id = p_payment_id;

  if v_authorized is not true then
    raise exception 'Not authorized to generate a receipt for this payment';
  end if;

  select receipt_number into v_number from public.payments where id = p_payment_id;
  if v_number is null then
    v_seq := nextval('public.receipt_number_seq');
    v_number := 'RCT-' || lpad(v_seq::text, 6, '0');
    update public.payments set receipt_number = v_number where id = p_payment_id;
  end if;

  if my_key() is not null then
    v_actor_kind := 'staff'; v_actor_key := my_key(); v_actor_name := (select name from public.profiles where agent_key = my_key());
  else
    v_actor_kind := 'client';
    select id::text, client_name into v_actor_key, v_actor_name from public.client_portal_access where auth_uid = auth.uid();
  end if;

  insert into public.receipt_log(payment_id, receipt_number, actor_kind, actor_key, actor_name, channel)
  values (p_payment_id, v_number, v_actor_kind, v_actor_key, v_actor_name, coalesce(p_channel,'download'));

  return v_number;
end;
$function$;
