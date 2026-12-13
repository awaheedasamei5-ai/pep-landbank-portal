-- Existing reviews keep their current attachment and receive an identifier
-- when re-opened or when the saved suggestions change.
alter table public.allocation_requests add column authorization_review_id uuid;

-- The request still obeys its existing row policies. This trigger runs as
-- owner so the permitted send-back can write to the private evidence table
-- without granting application roles access to that table.
create or replace function app_allocation_private.retain_reversed_allocation_evidence()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.authorization_review_id := case when new.status = 'Awaiting Authorization' then pg_catalog.gen_random_uuid() end;
    return new;
  end if;

  new.authorization_review_id := old.authorization_review_id;
  if new.status = 'Awaiting Authorization'
     and (old.status is distinct from new.status or old.suggested_plots is distinct from new.suggested_plots) then
    new.authorization_review_id := pg_catalog.gen_random_uuid();
  end if;

  if (new.status = 'Pending' and old.status in ('Allocated', 'Awaiting Authorization'))
     or (new.status = 'Awaiting Authorization' and old.status = new.status
         and old.suggested_plots is distinct from new.suggested_plots) then
    if nullif(pg_catalog.btrim(old.auth_doc_photo_path), '') is not null then
      insert into app_allocation_private.retired_authorizations
        (allocation_id, photo_path, plot_number, suggested_plots, uploaded_by, uploaded_at,
         retired_by, retirement_reason)
      values
        (old.id, old.auth_doc_photo_path, old.plot_number, old.suggested_plots,
         old.auth_doc_uploaded_by, old.auth_doc_uploaded_at, auth.uid(),
         case when old.status = 'Allocated' then 'allocation_reversed' else 'returned_for_changes' end);
    end if;
    new.auth_doc_photo_path := null;
    new.auth_doc_uploaded_by := null;
    new.auth_doc_uploaded_at := null;
    new.auth_doc_ai_status := null;
    new.auth_doc_ai_note := null;
  elsif old.status = 'Awaiting Authorization' and new.status = 'Allocated' and exists (
    select 1 from app_allocation_private.retired_authorizations prior
    where prior.allocation_id = old.id and prior.photo_path = new.auth_doc_photo_path
  ) then
    raise exception 'Attach a new signed authorization photo for the current plot options.' using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function app_allocation_private.retain_reversed_allocation_evidence() from public, anon, authenticated;

-- The existing Preserve and Require triggers still run first, under the
-- original caller, before this trigger handles the archive.
drop trigger allocation_retain_reversed_evidence on public.allocation_requests;
create trigger allocation_retain_reversed_evidence
before insert or update of status, suggested_plots, authorization_review_id on public.allocation_requests
for each row
execute function app_allocation_private.retain_reversed_allocation_evidence();
