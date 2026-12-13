-- A custodian's vault may be hidden by the general treasury vault policy.
-- Resolve count visibility with a narrow definer helper instead of relying on
-- the caller's ability to select the vault row in the count RLS expression.
create or replace function app_finance_private.can_read_cash_count(p_vault_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.profiles p where p.id=auth.uid() and p.active
    and (p.role='manager' or exists(select 1 from public.finance_role_assignments a
      where a.profile_id=p.id and a.revoked_at is null
        and a.finance_role in ('finance_head','finance_operator','finance_auditor'))
      or exists(select 1 from public.finance_vaults v
        where v.id=p_vault_id and v.custodian_profile_id=p.id)));
$$;
revoke all on function app_finance_private.can_read_cash_count(uuid) from public,anon;
grant execute on function app_finance_private.can_read_cash_count(uuid) to authenticated;
drop policy finance_cash_counts_read on public.finance_cash_counts;
create policy finance_cash_counts_read on public.finance_cash_counts for select to authenticated
  using (app_finance_private.can_read_cash_count(vault_id));

