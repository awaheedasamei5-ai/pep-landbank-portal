-- The V1-compatible Storage policies on this project include broad permissive
-- rules for other buckets. Restrictive guards make those rules harmless for
-- archived bank statements without changing access to the other buckets.
-- Only the server's service role can download an archived CSV. A signed-in
-- Finance uploader may delete an unlinked failed upload through delete_many.

create policy finance_bank_source_select_guard on storage.objects
  as restrictive for select to anon, authenticated
  using (
    bucket_id <> 'finance-bank-statements'
    or (
      storage.allow_only_operation('object.delete_many')
      and split_part(name, '/', 1) = (select auth.uid())::text
      and public.finance_bank_can_import()
      and not exists (
        select 1 from public.finance_bank_statements s
        where s.source_object_path = name
      )
    )
  );

create policy finance_bank_source_insert_guard on storage.objects
  as restrictive for insert to anon, authenticated
  with check (
    bucket_id <> 'finance-bank-statements'
    or (
      name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.csv$'
      and split_part(name, '/', 1) = (select auth.uid())::text
      and public.finance_bank_can_import()
    )
  );

create policy finance_bank_source_delete_guard on storage.objects
  as restrictive for delete to anon, authenticated
  using (
    bucket_id <> 'finance-bank-statements'
    or (
      storage.allow_only_operation('object.delete_many')
      and split_part(name, '/', 1) = (select auth.uid())::text
      and public.finance_bank_can_import()
      and not exists (
        select 1 from public.finance_bank_statements s
        where s.source_object_path = name
      ))
  );

create policy finance_bank_source_update_guard on storage.objects
  as restrictive for update to anon, authenticated
  using (bucket_id <> 'finance-bank-statements')
  with check (bucket_id <> 'finance-bank-statements');
