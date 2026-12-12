-- Apply only after the source-CSV UI is READY on V2 production. Until then the
-- old production UI still needs the eight-argument importer during cutover.
-- The intermediate nine-argument browser importer must also stay available
-- until the verified server-import UI is live.
revoke all on function public.finance_import_bank_statement(uuid,date,date,numeric,numeric,text,text,jsonb)
  from public, anon, authenticated;
revoke all on function public.finance_import_bank_statement(uuid,date,date,numeric,numeric,text,text,text,jsonb)
  from public, anon, authenticated;

