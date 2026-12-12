-- The recorded correction relationship is visible only to active Management.
create function public.finance_payment_correction_links(p_payment_ids uuid[])
returns table (
  voided_payment_id uuid,
  voided_receipt_number text,
  replacement_payment_id uuid,
  replacement_receipt_number text
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.my_role() is distinct from 'manager' then
    raise exception 'Management access required.' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_payment_ids), 0) > 100 then
    raise exception 'Too many payments for one correction lookup.' using errcode = '22023';
  end if;

  return query
    select original.id, original.receipt_number, replacement.id, replacement.receipt_number
    from app_allocation_private.payment_allocation_corrections as correction
    join public.payments as original on original.id = correction.voided_payment_id
    join public.payments as replacement on replacement.id = correction.replacement_payment_id
      and replacement.lead_id = original.lead_id
    where original.id = any(p_payment_ids) or replacement.id = any(p_payment_ids);
end;
$$;

revoke all on function public.finance_payment_correction_links(uuid[]) from public, anon, authenticated;
grant execute on function public.finance_payment_correction_links(uuid[]) to authenticated;
