-- V2 production imports bank evidence through finance-bank-import and the
-- service-role-only verified importer. Close both browser-callable legacy
-- overloads that accepted client supplied rows without archived byte checks.
revoke all on function public.finance_import_bank_statement(uuid,date,date,numeric,numeric,text,text,jsonb)
  from public, anon, authenticated;
revoke all on function public.finance_import_bank_statement(uuid,date,date,numeric,numeric,text,text,text,jsonb)
  from public, anon, authenticated;
