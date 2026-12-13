-- The reference survives removal of the operational request. The private
-- object stays at its original key and is never copied or overwritten.
create table app_allocation_private.reversed_authorizations (
  allocation_id uuid not null,
  photo_path text not null,
  plot_number text,
  uploaded_by text,
  uploaded_at timestamptz,
  reversed_by uuid,
  reversed_at timestamptz not null default now(),
  primary key (allocation_id, photo_path)
);

alter table app_allocation_private.reversed_authorizations enable row level security;
revoke all on app_allocation_private.reversed_authorizations from public, anon, authenticated;

create function app_allocation_private.retain_reversed_allocation_evidence()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.status = 'Pending' then
    if nullif(pg_catalog.btrim(old.auth_doc_photo_path), '') is not null then
      insert into app_allocation_private.reversed_authorizations
        (allocation_id, photo_path, plot_number, uploaded_by, uploaded_at, reversed_by)
      values
        (old.id, old.auth_doc_photo_path, old.plot_number, old.auth_doc_uploaded_by,
         old.auth_doc_uploaded_at, auth.uid());
    end if;
    new.auth_doc_photo_path := null;
    new.auth_doc_uploaded_by := null;
    new.auth_doc_uploaded_at := null;
    new.auth_doc_ai_status := null;
    new.auth_doc_ai_note := null;
  elsif exists (
    select 1 from app_allocation_private.reversed_authorizations prior
    where prior.allocation_id = old.id and prior.photo_path = new.auth_doc_photo_path
  ) then
    raise exception 'Attach a new signed authorization photo after reversing an allocation.' using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function app_allocation_private.retain_reversed_allocation_evidence() from public, anon, authenticated;

-- PostgreSQL fires same-kind triggers by name. Preserve runs before Retain,
-- so direct reversals are rejected before the archive and attachment reset.
create trigger allocation_retain_reversed_evidence
before update of status on public.allocation_requests
for each row when ((old.status = 'Allocated' and new.status = 'Pending')
                or (old.status = 'Awaiting Authorization' and new.status = 'Allocated'))
execute function app_allocation_private.retain_reversed_allocation_evidence();
