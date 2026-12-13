create function public.confirm_current_allocation_review(
  p_allocation_id uuid,
  p_plot_number text,
  p_note text,
  p_review_id uuid,
  p_photo_path text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  review_id uuid;
  photo_path text;
begin
  -- Lock the same row as the confirmation routine. An attachment change
  -- either commits before this check or waits for confirmation to finish.
  select a.authorization_review_id, a.auth_doc_photo_path
    into review_id, photo_path
  from public.allocation_requests a
  where a.id = p_allocation_id and a.status = 'Awaiting Authorization'
  for update;

  if not found then
    raise exception 'This allocation is no longer available for confirmation. Refresh the request.' using errcode = '42501';
  end if;
  if p_photo_path is null or photo_path is distinct from p_photo_path
     or review_id is distinct from p_review_id then
    raise exception 'The allocation review changed. Review the current plot options and signed photo before confirming.'
      using errcode = '23514';
  end if;

  return public.confirm_allocation(p_allocation_id, p_plot_number, p_note);
end;
$$;

revoke all on function public.confirm_current_allocation_review(uuid,text,text,uuid,text) from public, anon, authenticated;
grant execute on function public.confirm_current_allocation_review(uuid,text,text,uuid,text) to authenticated;
