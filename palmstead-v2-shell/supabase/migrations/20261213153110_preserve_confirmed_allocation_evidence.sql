create function app_allocation_private.preserve_confirmed_allocation_evidence()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if row(new.auth_doc_photo_path, new.auth_doc_uploaded_by, new.auth_doc_uploaded_at,
         new.auth_doc_ai_status, new.auth_doc_ai_note)
     is distinct from
     row(old.auth_doc_photo_path, old.auth_doc_uploaded_by, old.auth_doc_uploaded_at,
         old.auth_doc_ai_status, old.auth_doc_ai_note) then
    raise exception 'Signed evidence is locked after allocation confirmation.' using errcode = '23514';
  end if;

  -- Inventory corrections and reversals already run through owner-executed RPCs.
  if row(new.status, new.lead_id, new.plot_number, new.suggested_plots,
         new.allocated_by, new.resolved_at, new.history)
     is distinct from
     row(old.status, old.lead_id, old.plot_number, old.suggested_plots,
         old.allocated_by, old.resolved_at, old.history)
     and current_user is distinct from (
       select pg_catalog.pg_get_userbyid(p.proowner)
       from pg_catalog.pg_proc p
       where p.oid = 'public.confirm_allocation(uuid,text,text)'::regprocedure
     ) then
    raise exception 'Use the allocation correction workflow to change a confirmed allocation.' using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function app_allocation_private.preserve_confirmed_allocation_evidence() from public, anon, authenticated;

create trigger allocation_preserve_confirmed_evidence
before update on public.allocation_requests
for each row when (old.status = 'Allocated')
execute function app_allocation_private.preserve_confirmed_allocation_evidence();
