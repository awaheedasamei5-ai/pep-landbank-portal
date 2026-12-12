-- Cancel an unclaimed receipt SMS in the same transaction as the void.
-- Installing the trigger does not rewrite historical outbox records.
create function app_finance_private.cancel_queued_receipt_sms_on_void()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.finance_receipt_sms_outbox
     set status = 'cancelled',
         lease_until = null,
         last_error = 'Payment was voided before the receipt SMS was sent.',
         updated_at = pg_catalog.clock_timestamp()
   where payment_id = new.id
     and status = 'queued';
  return new;
end;
$$;

revoke all on function app_finance_private.cancel_queued_receipt_sms_on_void()
  from public, anon, authenticated, service_role;

create trigger payments_cancel_queued_receipt_sms_on_void
after update of status on public.payments
for each row
when (old.status is distinct from new.status and new.status = 'voided')
execute function app_finance_private.cancel_queued_receipt_sms_on_void();
