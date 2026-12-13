-- Cash vaults currently require a custodian by constraint. Keep the RPC checks
-- null-safe as well, so a future vault-schema change cannot widen access.
do $$
declare v_signature text; v_definition text;
begin
  foreach v_signature in array array[
    'public.finance_submit_cash_count(uuid,jsonb,text)',
    'public.finance_cash_count_detail(uuid)'
  ] loop
    select pg_get_functiondef(v_signature::regprocedure) into v_definition;
    if v_definition is null or position('v_vault.custodian_profile_id<>v_actor' in v_definition)=0 then
      raise exception 'Expected custodian check missing in %; migration stopped.',v_signature;
    end if;
    execute replace(v_definition,
      'v_vault.custodian_profile_id<>v_actor',
      'v_vault.custodian_profile_id is distinct from v_actor');
  end loop;
end $$;
revoke all on function public.finance_submit_cash_count(uuid,jsonb,text) from public,anon;
revoke all on function public.finance_cash_count_detail(uuid) from public,anon;
grant execute on function public.finance_submit_cash_count(uuid,jsonb,text) to authenticated;
grant execute on function public.finance_cash_count_detail(uuid) to authenticated;

