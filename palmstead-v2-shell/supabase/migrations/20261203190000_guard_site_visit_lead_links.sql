-- A Site Visit can be linked to its recorder's personal lead or a Company Lead.
-- RLS controls which visit a caller may edit; this trigger protects the
-- cross-table ownership invariant even when the Data API is called directly.
create or replace function public.guard_site_visit_lead_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lead_owner text;
begin
  if tg_op = 'UPDATE' then
    if old.lead_id is not null and new.lead_id is distinct from old.lead_id then
      raise exception 'An existing visit lead link cannot be replaced or removed';
    end if;
    if new.lead_id is not distinct from old.lead_id then
      return new;
    end if;
  end if;
  if new.lead_id is null then
    return new;
  end if;

  if new.deleted_at is not null then
    raise exception 'A cancelled visit cannot be linked to a lead';
  end if;

  select l.agent_key into v_lead_owner
  from public.leads l
  where l.id = new.lead_id and l.deleted_at is null;

  if v_lead_owner is null then
    raise exception 'Choose an active lead';
  end if;
  if v_lead_owner <> new.agent_key and v_lead_owner <> 'company' then
    raise exception 'The lead belongs to another staff pipeline';
  end if;

  -- The caller can only associate a Company Lead when that pool is visible.
  -- Management has company-wide access; RLS separately checks the visit row.
  if auth.uid() is not null and v_lead_owner = 'company'
    and public.my_role() <> 'manager'
    and not public.has_permission('company_leads.view') then
    raise exception 'Company Leads access is required';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_site_visit_lead_link() from public, anon, authenticated;

drop trigger if exists guard_site_visit_lead_link_trigger on public.site_visits;
create trigger guard_site_visit_lead_link_trigger
before insert or update of lead_id on public.site_visits
for each row execute function public.guard_site_visit_lead_link();
