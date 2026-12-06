-- Keep operational booking ownership separate from where a visit's client
-- outcome and cost belong. Management still authorizes the whole visit day.
alter table public.site_visits
  add column client_pool text not null default 'unlinked'
  constraint site_visits_client_pool_check
  check (client_pool in ('personal', 'company', 'unlinked', 'unknown'));

alter table public.site_visit_cost_allocations
  add column charge_pool text not null default 'unknown',
  add column charge_agent_key text,
  add constraint site_visit_cost_allocations_charge_group_check check (
    charge_pool in ('personal', 'company', 'unlinked', 'unknown')
    and ((charge_pool = 'personal' and nullif(btrim(charge_agent_key), '') is not null)
      or (charge_pool <> 'personal' and charge_agent_key is null))
  );

-- Only classify exact historical links with evidence. A missing link is not
-- proof of a personal client. An old link that is no longer verifiable stays
-- unknown. This changes grouping metadata, not the approved amount, approval
-- timestamp, original booker, visit confirmation, or the client cost ledger.
update public.site_visits v
set client_pool = coalesce((
  select case
    when l.agent_key = 'company' then 'company'
    when l.agent_key = v.agent_key and nullif(btrim(v.agent_key), '') is not null then 'personal'
    else 'unknown' end
  from public.leads l
  where l.id = v.lead_id and l.deleted_at is null
), 'unknown')
where v.lead_id is not null;

-- Historical allocation mismatches are not healed by guessing. The existing
-- reviewed amounts and client ledger stay intact and can be reconciled later.
update public.site_visit_cost_allocations a
set charge_pool = v.client_pool,
    charge_agent_key = case when v.client_pool = 'personal' then v.agent_key end
from public.site_visits v
where a.visit_id = v.id and a.agent_key = v.agent_key
  and a.lead_id is not distinct from v.lead_id;

create index site_visit_cost_allocations_charge_staff_idx
on public.site_visit_cost_allocations(charge_agent_key, visit_id)
where charge_pool = 'personal';

create or replace function public.guard_site_visit_lead_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lead_owner text;
  v_exact_pool text;
begin
  if tg_op = 'UPDATE' then
    if new.agent_key is distinct from old.agent_key then
      raise exception 'The original visit recorder cannot be changed' using errcode = '23514';
    end if;
    if new.client_pool is distinct from old.client_pool then
      raise exception 'The saved visit client group cannot be changed directly' using errcode = '23514';
    end if;
    if old.lead_id is not null and new.lead_id is distinct from old.lead_id then
      raise exception 'An existing visit lead link cannot be replaced or removed' using errcode = '23514';
    end if;
    if new.lead_id is not distinct from old.lead_id then
      return new;
    end if;
  else
    new.client_pool := coalesce(new.client_pool, 'unlinked');
    if new.client_pool not in ('personal', 'company', 'unlinked') then
      raise exception 'Choose a client group for this visit' using errcode = '23514';
    end if;
    if new.client_pool = 'personal' and nullif(btrim(new.agent_key), '') is null then
      raise exception 'A personal visit needs a staff recorder' using errcode = '23514';
    end if;
  end if;

  if new.lead_id is not null then
    if new.deleted_at is not null then
      raise exception 'A cancelled visit cannot be linked to a lead' using errcode = '23514';
    end if;
    select l.agent_key into v_lead_owner
    from public.leads l
    where l.id = new.lead_id and l.deleted_at is null;
    if nullif(btrim(v_lead_owner), '') is null then
      raise exception 'Choose an active lead' using errcode = '23514';
    end if;
    if v_lead_owner is distinct from new.agent_key and v_lead_owner <> 'company' then
      raise exception 'The lead belongs to another staff pipeline' using errcode = '23514';
    end if;

    v_exact_pool := case when v_lead_owner = 'company' then 'company' else 'personal' end;
    if new.client_pool in ('personal', 'company') and new.client_pool <> v_exact_pool then
      raise exception 'The selected lead is in a different client group' using errcode = '23514';
    end if;
    new.client_pool := v_exact_pool;
  end if;

  -- The chosen Company group is subject to the same access test with or
  -- without a linked lead. Creating a lead still requires its separate grant.
  if new.client_pool = 'company' and auth.uid() is not null
    and public.my_role() is distinct from 'manager'
    and not coalesce(public.has_permission('company_leads.view'), false) then
    raise exception 'Company Leads access is required' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_site_visit_lead_link() from public, anon, authenticated;
drop trigger if exists guard_site_visit_lead_link_trigger on public.site_visits;
create trigger guard_site_visit_lead_link_trigger
before insert or update of lead_id, client_pool, agent_key on public.site_visits
for each row execute function public.guard_site_visit_lead_link();

-- Derive accounting metadata on each allocator write, never from a browser
-- value. The existing allocator still controls exact approved day totals,
-- rounding, date boundaries, and lead-level ledger reconciliation.
create function public.set_site_visit_allocation_charge_group()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pool text;
  v_recorder text;
begin
  select v.client_pool, v.agent_key into v_pool, v_recorder
  from public.site_visits v
  where v.id = new.visit_id and v.agent_key = new.agent_key
    and v.lead_id is not distinct from new.lead_id;

  new.charge_pool := coalesce(v_pool, 'unknown');
  new.charge_agent_key := case when v_pool = 'personal' then v_recorder end;
  return new;
end;
$$;

revoke all on function public.set_site_visit_allocation_charge_group() from public, anon, authenticated;
create trigger set_site_visit_allocation_charge_group_trigger
before insert or update on public.site_visit_cost_allocations
for each row execute function public.set_site_visit_allocation_charge_group();

-- Existing row triggers, not a public RPC, are the authorized route to
-- recalculate approved amounts. Make the call work with the same staff and
-- Management operations even without broad Supabase default routine grants.
alter function public.trg_site_visits_cost_attribution() security definer;
alter function public.trg_site_visits_cost_attribution() set search_path = '';
alter function public.trg_weekly_visit_actual_cost_attribution() security definer;
alter function public.trg_weekly_visit_actual_cost_attribution() set search_path = '';
revoke all on function public.trg_site_visits_cost_attribution(),
  public.trg_weekly_visit_actual_cost_attribution(),
  public.sync_site_visit_cost_attribution(date) from public, anon, authenticated;
