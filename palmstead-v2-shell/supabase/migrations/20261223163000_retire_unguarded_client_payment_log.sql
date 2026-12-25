-- Client payment submissions use the request-identified RPC. Prevent older tabs or
-- direct client calls from bypassing duplicate retry protection.
revoke all on function public.finance_log_client_payment(uuid,numeric,date,text,text,text)
  from public,anon,authenticated;
