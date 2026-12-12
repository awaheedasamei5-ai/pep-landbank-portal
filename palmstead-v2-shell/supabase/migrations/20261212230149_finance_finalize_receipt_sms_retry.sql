-- Serialize retry scheduling with the payment void. No existing rows are updated
-- by this migration.
create function public.finalize_finance_receipt_sms_retry(
  p_outbox_id uuid,
  p_payment_id uuid,
  p_attempt_count integer,
  p_last_error text,
  p_provider_status jsonb
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  payment_status text;
  retry_status text;
begin
  if p_attempt_count is null or p_attempt_count not between 1 and 4 then
    return null;
  end if;

  -- The void locks the payment before it updates the outbox. Keep that order.
  select payment.status into payment_status
    from public.payments as payment
    where payment.id = p_payment_id
    for no key update;
  if not found then
    return null;
  end if;

  update public.finance_receipt_sms_outbox as outbox
    set status = case when payment_status = 'approved' then 'queued' else 'cancelled' end,
        next_attempt_at = case when payment_status = 'approved'
          then pg_catalog.clock_timestamp() + pg_catalog.make_interval(mins => (1 << p_attempt_count))
          else outbox.next_attempt_at end,
        lease_until = null,
        provider_accepted_at = null,
        provider_reference = null,
        last_error = case when payment_status = 'approved' then p_last_error
          else 'Payment is no longer approved. The receipt SMS will not be retried.' end,
        provider_status = p_provider_status,
        updated_at = pg_catalog.clock_timestamp()
    where outbox.id = p_outbox_id
      and outbox.payment_id = p_payment_id
      and outbox.status = 'sending'
      and outbox.attempt_count = p_attempt_count
    returning outbox.status into retry_status;
  return retry_status;
end;
$$;

revoke all on function public.finalize_finance_receipt_sms_retry(uuid, uuid, integer, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.finalize_finance_receipt_sms_retry(uuid, uuid, integer, text, jsonb)
  to service_role;
