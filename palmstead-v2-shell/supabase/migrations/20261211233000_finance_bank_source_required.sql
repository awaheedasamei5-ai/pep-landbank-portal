-- Apply only after the source-CSV UI is READY on V2 production. Until then the
-- old production UI still needs the eight-argument importer during cutover.
revoke all on function public.finance_import_bank_statement(uuid,date,date,numeric,numeric,text,text,jsonb)
  from public, anon, authenticated;

