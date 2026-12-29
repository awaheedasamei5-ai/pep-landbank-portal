-- Keep the existing every-minute Finance worker schedules and all claim,
-- retry, lease-expiry and provider-delivery logic. Do not invoke an Edge
-- worker when there is no due queued row and no expired sending lease.
-- Preserve the existing token/configuration check even when idle.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

create or replace function public.dispatch_finance_receipt_sms()
returns void
language plpgsql
security definer
set search_path = public, vault, pg_temp
set row_security = off
as $$
declare v_token text;
begin
  select decrypted_secret into v_token
  from vault.decrypted_secrets
  where name = 'finance_receipt_sms_worker_token'
  limit 1;
  if v_token is null then raise exception 'Finance receipt SMS worker token is not configured.'; end if;
  if not exists (
    select 1 from public.finance_receipt_sms_outbox
    where status = 'queued' and next_attempt_at <= now()
  ) and not exists (
    select 1 from public.finance_receipt_sms_outbox
    where status = 'sending' and lease_until < now()
  ) then return; end if;
  perform net.http_post(
    url := 'https://sbydzrlzqxcdbudjaube.supabase.co/functions/v1/process-finance-receipt-sms',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-internal-secret', v_token),
    body := jsonb_build_object('source', 'finance_payment_approval')
  );
end;
$$;

create or replace function public.dispatch_finance_monthly_reminders()
returns void
language plpgsql
security definer
set search_path = public, vault, pg_temp
set row_security = off
as $$
declare v_token text;
begin
  select decrypted_secret into v_token from vault.decrypted_secrets
  where name = 'finance_monthly_reminder_worker_token' limit 1;
  if v_token is null then raise exception 'Monthly reminder worker token is not configured.'; end if;
  if not exists (
    select 1 from public.finance_monthly_payment_reminder_outbox
    where status = 'queued' and next_attempt_at <= now()
  ) and not exists (
    select 1 from public.finance_monthly_payment_reminder_outbox
    where status = 'sending' and lease_until < now()
  ) then return; end if;
  perform net.http_post(
    url := 'https://sbydzrlzqxcdbudjaube.supabase.co/functions/v1/process-finance-monthly-reminders',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-internal-secret', v_token),
    body := jsonb_build_object('source', 'finance_monthly_reminder_cron')
  );
end;
$$;

commit;
