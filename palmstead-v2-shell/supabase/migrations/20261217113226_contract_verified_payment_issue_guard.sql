-- Ledger-based contracts must reflect Finance as of issuance, not before PDF
-- rendering or upload. The already issued bytes and older flows are untouched.
create schema if not exists app_contract_issue_private;
revoke all on schema app_contract_issue_private from public, anon, authenticated;

create function app_contract_issue_private.check_reviewed_ledger_on_issue()
returns trigger
language plpgsql volatile security definer set search_path = ''
as $$
declare
  caller text;
  owner_key text;
  current_paid numeric;
  posted_paid numeric;
  clean boolean;
  actual_fingerprint text;
  checked_paid text := new.field_values_snapshot->>'paymentApprovedPesewas';
  checked_fingerprint text := new.field_values_snapshot->>'paymentApprovedFingerprint';
begin
  if new.field_values_snapshot->>'paymentSource' is distinct from 'approved-ledger' then
    return new;
  end if;
  caller := public.my_key();
  if auth.uid() is null or caller is null or new.generated_by is distinct from caller
     or not coalesce(public.has_permission('contracts.generate'), false) or new.lead_id is null then
    raise exception 'Finance basis is not available for this contract.' using errcode = '42501';
  end if;
  if checked_paid is null or checked_paid !~ '^[0-9]{1,12}$'
     or checked_fingerprint is null or checked_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'Review the Finance basis again before issuing this contract.' using errcode = '40001';
  end if;

  -- A committed payment approval or void updates the same lead row. A SHARE
  -- lock serializes this read with those Finance commits, without changing
  -- any Finance data or taking a lock on individual receipt rows.
  select l.agent_key, l.amt_paid into owner_key, current_paid
  from public.leads l where l.id = new.lead_id and l.deleted_at is null
    and (l.agent_key = caller or coalesce(public.has_permission('payments.view_all'), false))
  for share;
  if not found or owner_key is null then
    raise exception 'Finance basis is not available for this contract.' using errcode = '42501';
  end if;
  select coalesce(sum(p.amount), 0), coalesce(bool_and(p.amount > 0 and p.amount * 100 = trunc(p.amount * 100) and p.voided_at is null), true),
      encode(sha256(convert_to(coalesce(string_agg(p.id::text || ':' || trunc(p.amount * 100)::text, E'\n' order by p.id), ''), 'UTF8')), 'hex')
    into posted_paid, clean, actual_fingerprint
  from public.payments p where p.lead_id = new.lead_id and p.status = 'approved';
  if not clean or current_paid is distinct from posted_paid
     or posted_paid * 100 is distinct from checked_paid::numeric
     or actual_fingerprint is distinct from checked_fingerprint then
    raise exception 'Approved payments changed since review. Refresh Finance and preview again.' using errcode = '40001';
  end if;
  return new;
end;
$$;
revoke all on function app_contract_issue_private.check_reviewed_ledger_on_issue() from public, anon, authenticated;
create trigger contract_verified_payment_issue_guard before insert on public.contract_generations
for each row execute function app_contract_issue_private.check_reviewed_ledger_on_issue();
