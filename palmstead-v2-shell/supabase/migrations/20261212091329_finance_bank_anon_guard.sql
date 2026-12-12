-- Anonymous callers must not evaluate Finance-only checks in the bank guard.
-- Otherwise broad legacy Storage policies can turn a denial into a SQL error.
alter policy finance_bank_source_select_guard on storage.objects to authenticated;
alter policy finance_bank_source_insert_guard on storage.objects to authenticated;
alter policy finance_bank_source_delete_guard on storage.objects to authenticated;

create policy finance_bank_source_anon_select_guard on storage.objects
  as restrictive for select to anon
  using (bucket_id <> 'finance-bank-statements');

create policy finance_bank_source_anon_insert_guard on storage.objects
  as restrictive for insert to anon
  with check (bucket_id <> 'finance-bank-statements');

create policy finance_bank_source_anon_delete_guard on storage.objects
  as restrictive for delete to anon
  using (bucket_id <> 'finance-bank-statements');

