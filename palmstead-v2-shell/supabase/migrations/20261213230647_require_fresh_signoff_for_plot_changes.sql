-- An existing signed authorization applies to the confirmed assignment.
-- Older application tabs must use the audited reversal and new sign-off.
create or replace function public.edit_allocated_plot(p_allocation_id uuid, p_new_plot_number text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception 'Changing the plot requires a new signed authorization. Undo the allocation and complete a new sign-off.'
    using errcode = '23514';
end;
$$;

revoke all on function public.edit_allocated_plot(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.edit_allocated_plot(uuid, text) to authenticated;

create function app_allocation_private.require_fresh_signoff_for_plot_changes()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.status = 'Allocated' then
    raise exception 'Changing the plot requires a new signed authorization. Undo the allocation and complete a new sign-off.'
      using errcode = '23514';
  end if;

  -- Standard uploads expose a Storage eTag. Reject a renamed copy of the
  -- retired photo when Storage provides matching fingerprints.
  if exists (
    select 1
    from app_allocation_private.retired_authorizations prior
    join storage.objects original on original.bucket_id = 'allocation-auth-docs' and original.name = prior.photo_path
    join storage.objects replacement on replacement.bucket_id = original.bucket_id and replacement.name = new.auth_doc_photo_path
    where prior.allocation_id = old.id and prior.retirement_reason = 'allocation_reversed'
      and nullif(pg_catalog.btrim(original.metadata->>'eTag', '"'), '')
          = nullif(pg_catalog.btrim(replacement.metadata->>'eTag', '"'), '')
  ) then
    raise exception 'This photo matches a retired authorization. Attach the signed form for the current plot.' using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function app_allocation_private.require_fresh_signoff_for_plot_changes() from public, anon, authenticated, service_role;

-- This runs after the other confirmation guards have checked the caller,
-- saved options and private attachment.
create trigger allocation_verify_fresh_plot_signoff
before update of status, plot_number on public.allocation_requests
for each row when ((old.status = 'Allocated' and new.status = 'Allocated'
                 and old.plot_number is distinct from new.plot_number)
                or (old.status = 'Awaiting Authorization' and new.status = 'Allocated'))
execute function app_allocation_private.require_fresh_signoff_for_plot_changes();
