-- The existing inventory, contract and audit transaction is now private.
alter function public.confirm_allocation(uuid, text, text) set schema app_allocation_private;
revoke all on function app_allocation_private.confirm_allocation(uuid, text, text) from public, anon, authenticated, service_role;

-- Older application tabs get a refresh message instead of confirming
-- without the review and photo identifiers. The owner still identifies
-- the trusted execution role for the existing allocation triggers.
create function public.confirm_allocation(p_allocation_id uuid, p_plot_number text, p_note text default null)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception 'Refresh Allocations before confirming. The current review and signed photo are required.'
    using errcode = '23514';
end;
$$;

revoke all on function public.confirm_allocation(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.confirm_allocation(uuid, text, text) to authenticated;

create or replace function public.confirm_current_allocation_review(
  p_allocation_id uuid,
  p_plot_number text,
  p_note text,
  p_review_id uuid,
  p_photo_path text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  review_id uuid;
  photo_path text;
begin
  -- Match the allocation update policy before exposing any request state.
  -- The private transaction performs its own confirmation authorization.
  select a.authorization_review_id, a.auth_doc_photo_path
    into review_id, photo_path
  from public.allocation_requests a
  where auth.uid() is not null and a.id = p_allocation_id and a.status = 'Awaiting Authorization'
    and (a.agent_key = public.my_key() or public.has_permission('allocations.manage'))
  for update;

  if not found then
    raise exception 'This allocation is no longer available for confirmation. Refresh the request.' using errcode = '42501';
  end if;
  if p_photo_path is null or photo_path is distinct from p_photo_path
     or review_id is distinct from p_review_id then
    raise exception 'The allocation review changed. Review the current plot options and signed photo before confirming.'
      using errcode = '23514';
  end if;

  return app_allocation_private.confirm_allocation(p_allocation_id, p_plot_number, p_note);
end;
$$;

notify pgrst, 'reload schema';
