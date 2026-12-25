-- All V2 application callers now use the request-identified RPC. Prevent an
-- older tab or direct client call from bypassing duplicate retry protection.
revoke all on function public.finance_log_client_payment(uuid,numeric,date,text,text,text)
  from public,anon,authenticated;
