-- Resolve an uncertain browser save by its exact request identity, including
-- when the lead was later reassigned and ordinary row reads no longer show it.
create function public.finance_find_client_payment_attempt(p_request_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_payment_id uuid;
begin
  if v_actor is null or p_request_id is null then
    raise exception 'Payment attempt access required.' using errcode='42501';
  end if;
  select id into v_payment_id from public.payments
    where logged_by=v_actor and client_request_id=p_request_id;
  return v_payment_id;
end;
$$;
revoke all on function public.finance_find_client_payment_attempt(uuid) from public,anon;
grant execute on function public.finance_find_client_payment_attempt(uuid) to authenticated;
