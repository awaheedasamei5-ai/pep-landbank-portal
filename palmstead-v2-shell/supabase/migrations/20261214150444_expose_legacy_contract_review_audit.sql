-- Read audit decisions for both active and removed PDFs, without using the
-- recovery endpoint or returning delivery tokens.
create function public.get_legacy_contract_link_review_audit(p_generation_id uuid)
returns table(
  contract_id uuid, reviewed_at timestamptz, reason text,
  reviewed_by uuid, reviewer_name text, withdrawn_at timestamptz,
  withdrawal_reason text, withdrawn_by uuid, withdrawer_name text
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or public.my_role() is distinct from 'manager' then
    raise exception 'Only Management can view a contract link review.' using errcode = '42501';
  end if;
  return query
    select r.contract_id, r.reviewed_at, r.reason, r.reviewed_by, reviewer.name,
           r.withdrawn_at, r.withdrawal_reason, r.withdrawn_by, withdrawer.name
    from app_allocation_private.legacy_contract_issuance_reviews r
    left join public.profiles reviewer on reviewer.id = r.reviewed_by
    left join public.profiles withdrawer on withdrawer.id = r.withdrawn_by
    where r.generation_id = p_generation_id;
end;
$$;

revoke all on function public.get_legacy_contract_link_review_audit(uuid) from public, anon, authenticated;
grant execute on function public.get_legacy_contract_link_review_audit(uuid) to authenticated;
