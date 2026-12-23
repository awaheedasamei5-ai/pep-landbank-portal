-- A saved private workspace draft can produce at most one Vault generation.
-- Existing generations have no marker; ordinary unsaved issuance is unchanged.
create unique index contract_generations_saved_workspace_issuance_uidx
  on public.contract_generations ((field_values_snapshot->>'issuanceWorkspaceDraftId'))
  where jsonb_exists(field_values_snapshot,'issuanceWorkspaceDraftId');

create function app_contract_issue_private.guard_saved_workspace_draft_issue()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_draft public.contract_workspace_drafts%rowtype;
  v_id uuid;
  v_at timestamptz;
begin
  if tg_op = 'UPDATE' then
    if (old.field_values_snapshot->>'issuanceWorkspaceDraftId') is distinct from (new.field_values_snapshot->>'issuanceWorkspaceDraftId')
      or (old.field_values_snapshot->>'issuanceWorkspaceDraftUpdatedAt') is distinct from (new.field_values_snapshot->>'issuanceWorkspaceDraftUpdatedAt') then
      raise exception 'Saved draft issuance identity cannot be changed.' using errcode='22023';
    end if;
    return new;
  end if;

  if not jsonb_exists(new.field_values_snapshot,'issuanceWorkspaceDraftId')
    and not jsonb_exists(new.field_values_snapshot,'issuanceWorkspaceDraftUpdatedAt') then
    return new;
  end if;
  if auth.uid() is null or not coalesce(public.has_permission('contracts.generate'),false)
    or new.generated_by is distinct from public.my_key() then
    raise exception 'Saved draft issuance access was not verified.' using errcode='42501';
  end if;
  v_id := (new.field_values_snapshot->>'issuanceWorkspaceDraftId')::uuid;
  v_at := (new.field_values_snapshot->>'issuanceWorkspaceDraftUpdatedAt')::timestamptz;
  if v_id is null or v_at is null then
    raise exception 'Saved draft identity is incomplete. Reopen the draft.' using errcode='22023';
  end if;
  select * into v_draft from public.contract_workspace_drafts
    where id=v_id and owner_user_id=auth.uid() for update;
  if not found then
    raise exception 'Saved draft is unavailable. Check the Contract Vault.' using errcode='40001';
  end if;
  if v_draft.lead_id is distinct from new.lead_id or v_draft.updated_at is distinct from v_at then
    raise exception 'Saved draft changed. Reopen and review it before issuing.' using errcode='40001';
  end if;
  -- Canonical UUID text prevents duplicate identities represented with different casing.
  new.field_values_snapshot := jsonb_set(new.field_values_snapshot,'{issuanceWorkspaceDraftId}',to_jsonb(v_id::text));
  return new;
end;
$function$;
revoke all on function app_contract_issue_private.guard_saved_workspace_draft_issue() from public, anon, authenticated, service_role;

create trigger contract_workspace_draft_issue_guard
before insert on public.contract_generations
for each row execute function app_contract_issue_private.guard_saved_workspace_draft_issue();

create trigger contract_workspace_draft_identity_immutable
before update of field_values_snapshot on public.contract_generations
for each row execute function app_contract_issue_private.guard_saved_workspace_draft_issue();
