alter table app_allocation_private.reversed_authorizations rename to retired_authorizations;
alter table app_allocation_private.retired_authorizations rename column reversed_by to retired_by;
alter table app_allocation_private.retired_authorizations rename column reversed_at to retired_at;
alter table app_allocation_private.retired_authorizations
  add column suggested_plots text,
  add column retirement_reason text not null default 'allocation_reversed'
    check (retirement_reason in ('allocation_reversed', 'returned_for_changes'));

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
  if new.status = 'Pending' then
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
  elsif exists (
    select 1 from app_allocation_private.retired_authorizations prior
    where prior.allocation_id = old.id and prior.photo_path = new.auth_doc_photo_path
  ) then
    raise exception 'Attach a new signed authorization photo before confirming the reopened request.' using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function app_allocation_private.retain_reversed_allocation_evidence() from public, anon, authenticated;

-- The existing Preserve and Require triggers still run first, under the
-- original caller, before this trigger handles the archive.
drop trigger allocation_retain_reversed_evidence on public.allocation_requests;
create trigger allocation_retain_reversed_evidence
before update of status on public.allocation_requests
for each row when ((old.status in ('Allocated', 'Awaiting Authorization') and new.status = 'Pending')
                or (old.status = 'Awaiting Authorization' and new.status = 'Allocated'))
execute function app_allocation_private.retain_reversed_allocation_evidence();
