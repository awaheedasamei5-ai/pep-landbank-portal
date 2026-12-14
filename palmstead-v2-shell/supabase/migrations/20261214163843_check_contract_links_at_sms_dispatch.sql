-- Authorize the complete SMS using one read snapshot and the same rule as
-- public downloads. The provider-facing service only receives a verdict.
create function public.contract_links_are_deliverable_for_sms(p_tokens text[])
returns boolean
language sql stable security invoker set search_path = ''
as $$
  select coalesce(cardinality(p_tokens) > 0, false)
    and not exists (
      select 1 from unnest(p_tokens) as links(token)
      where public.resolve_deliverable_contract_link(links.token) is null
    )
$$;

revoke all on function public.contract_links_are_deliverable_for_sms(text[]) from public, anon, authenticated;
grant execute on function public.contract_links_are_deliverable_for_sms(text[]) to service_role;
