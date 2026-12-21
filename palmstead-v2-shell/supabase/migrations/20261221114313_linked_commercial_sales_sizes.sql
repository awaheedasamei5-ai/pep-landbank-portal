begin;

-- Quotation pricing and the temporary allocation safeguard must already be live.
do $preflight$
declare
  allocation_guard regprocedure := pg_catalog.to_regprocedure('app_allocation_private.guard_new_active_request()');
begin
  if (select count(*) from information_schema.columns where table_schema='public' and table_name='app_config'
      and column_name in ('plot_price_70x70','plot_price_100x100')) <> 2 then
    raise exception 'Apply the managed Quotation prices before enabling linked sales.';
  end if;
  if allocation_guard is null
     or strpos(pg_get_functiondef(allocation_guard), 'Allocation is not available for this plot size yet.') = 0 then
    raise exception 'The two-size allocation safeguard must be active before enabling linked sales.';
  end if;
end;
$preflight$;

alter table public.leads add column sales_estate_key text;
alter table public.leads add constraint leads_catalog_plot_whole_qty_and_terms_chk
  check (
    case when plot_type in ('70 × 70 ft', '100 × 100 ft') then (
      sales_estate_key in ('royal-palm','nova-royal') and no_plots >= 1 and no_plots = trunc(no_plots)
      and unit_price between 0.01 and 999999999.99 and unit_price = round(unit_price,2)
      and discount >= 0 and discount = round(discount,2)
      and net_total >= 0 and net_total = unit_price * no_plots - discount
      and grand_total > 0 and grand_total >= net_total and grand_total = round(grand_total,2)
      and (payment_plan in ('3 Months','6 Months','9 Months','12 Months') or (payment_plan = 'Full Payment' and grand_total = net_total))
      and (deposit_target is null or (deposit_target between 0 and grand_total and deposit_target = round(deposit_target, 2)))
    ) is true else sales_estate_key is null end
  ) not valid;

-- Do not allow editing a legacy deal into a new-size deal (or a new deal
-- out of its recorded identity) behind an already-issued document.
create function public.preserve_commercial_plot_identity() returns trigger
language plpgsql security invoker set search_path = '' as $body$
begin
  if (old.plot_type in ('70 × 70 ft','100 × 100 ft') or new.plot_type in ('70 × 70 ft','100 × 100 ft'))
     and (old.plot_type is distinct from new.plot_type or old.sales_estate_key is distinct from new.sales_estate_key
       or old.no_plots is distinct from new.no_plots) then
    raise exception 'This deal keeps its recorded plot size, quantity and estate. Start a separate deal for different land.';
  end if;
  if new.plot_type in ('70 × 70 ft','100 × 100 ft')
     and new.grand_total is distinct from old.grand_total then
    if new.grand_total < coalesce(old.amt_paid, 0) then
      raise exception 'The revised agreement cannot be less than payments already posted.';
    end if;
    -- Recompute from the locked lead row. Never overwrite prior receipt snapshots.
    new.balance := greatest(new.grand_total - coalesce(new.amt_paid, 0), 0);
  end if;
  return new;
end;
$body$;
revoke all on function public.preserve_commercial_plot_identity() from public, anon, authenticated;
create trigger preserve_commercial_plot_identity before update of plot_type, sales_estate_key, no_plots, grand_total on public.leads
for each row execute function public.preserve_commercial_plot_identity();

-- Patch only the live booking entry point's pricing/type fields. Do not
-- replace its latest permissions, consent, or duplicate protections.
do $migration$
declare
  definition text := pg_get_functiondef('public.create_site_visit_with_lead(jsonb,jsonb)'::regprocedure);
  checked_definition text := definition;
  type_fragment constant text := $$p_lead->>'plotType' not in ('Full Plot', 'Half Plot')$$;
  insert_old constant text := $$amt_paid, grand_total, net_total, discount, balance, stage, lead_source)$$;
  vals_old constant text := $$0, v_grand_total, v_net_total, v_discount, v_grand_total, '1', 'Site visit')$$;
  vars_old constant text := '  v_grand_total numeric;';
  lead_insert_start constant text := '  insert into public.leads (agent_key, name, contact, plot_type, no_plots, unit_price, payment_plan,';
begin
  if exists (select 1 from unnest(array[type_fragment,insert_old,vals_old,vars_old,lead_insert_start]) m(fragment)
             where (length(checked_definition)-length(replace(checked_definition,fragment,''))) <> length(fragment)) then
    raise exception 'Booking function changed; recheck catalog support before deploying.';
  end if;
  definition := replace(definition, type_fragment, $$p_lead->>'plotType' not in ('Full Plot','Half Plot','70 × 70 ft','100 × 100 ft')$$);
  definition := replace(definition, vars_old, vars_old || E'\n  v_catalog_price numeric;\n  v_sales_estate_key text;');
  definition := replace(definition, insert_old, 'amt_paid, grand_total, net_total, discount, balance, stage, lead_source, sales_estate_key)');
  definition := replace(definition, vals_old, $$0, v_grand_total, v_net_total, v_discount, v_grand_total, '1', 'Site visit', v_sales_estate_key)$$);
  definition := replace(definition, lead_insert_start, $logic$
  -- Check current cash pricing after the existing booking lock/duplicate check.
  if p_lead->>'plotType' in ('70 × 70 ft','100 × 100 ft') then
    v_sales_estate_key := case p_visit->>'site'
      when 'Royal Palm Enclave, Tsopoli' then 'royal-palm'
      when 'Nova Royal Enclave' then 'nova-royal' end;
    select case p_lead->>'plotType' when '70 × 70 ft' then plot_price_70x70 else plot_price_100x100 end
      into v_catalog_price from public.app_config where id=1;
    if v_sales_estate_key is null or v_catalog_price is null or v_no_plots is null or v_no_plots <= 0
        or v_no_plots <> trunc(v_no_plots) or v_unit_price is distinct from v_catalog_price
        or v_discount is distinct from 0::numeric or v_grand_total is distinct from v_catalog_price * v_no_plots
        or v_net_total is distinct from v_grand_total
        or p_visit->>'plot' is distinct from (trim_scale(v_no_plots)::text || case when v_no_plots=1 then ' plot · ' else ' plots · ' end || (p_lead->>'plotType')) then
      raise exception 'Plot details or cash price changed. Refresh and check this visit before saving.';
    end if;
  end if;
$logic$ || lead_insert_start);
  execute definition;
end;
$migration$;

-- Finance approvals still post normally. The payment producer must not
-- send these two sizes into the existing standard-size allocation flow.
do $migration$
declare
  definition text := pg_get_functiondef('public.approve_payment(uuid)'::regprocedure);
  gate constant text := 'if v_pct >= v_threshold then';
begin
  if (length(definition)-length(replace(definition,gate,''))) <> length(gate) then
    raise exception 'Payment approval changed; recheck the commercial-size handoff before deploying.';
  end if;
  execute replace(definition, gate, $$if v_pct >= v_threshold and coalesce(v_lead.plot_type,'') not in ('70 × 70 ft','100 × 100 ft') then$$);
end;
$migration$;

-- The terms in a reviewed PDF must match the linked deal at the Vault INSERT.
-- This lock also serializes the comparison with concurrent changes to its price/terms.
create function app_contract_issue_private.check_reviewed_catalog_terms_on_issue()
returns trigger
language plpgsql volatile security definer set search_path = ''
as $body$
declare
  deal public.leads%rowtype;
  caller text;
  expected jsonb;
  reviewed text := new.field_values_snapshot->>'reviewedCommercialTerms';
begin
  if new.lead_id is null then return new; end if;
  if not exists (select 1 from public.leads where id=new.lead_id
       and plot_type in ('70 × 70 ft','100 × 100 ft')) then return new; end if;

  caller := public.my_key();
  if auth.uid() is null or caller is null or new.generated_by is distinct from caller
     or not coalesce(public.has_permission('contracts.generate'),false) then
    raise exception 'Verified deal terms are not available for this contract.' using errcode='42501';
  end if;
  select l.* into deal from public.leads l where l.id=new.lead_id and l.deleted_at is null
    and (l.agent_key=caller or coalesce(public.has_permission('payments.view_all'),false)) for share;
  if not found then
    raise exception 'Verified deal terms are not available for this contract.' using errcode='42501';
  end if;
  expected := jsonb_build_object(
    'size',deal.plot_type, 'estate',deal.sales_estate_key, 'quantity',deal.no_plots,
    'unit_price',deal.unit_price, 'discount',deal.discount, 'net',deal.net_total,
    'total',deal.grand_total, 'deposit_target',deal.deposit_target, 'term',deal.payment_plan
  );
  if new.field_values_snapshot->>'paymentSource' is distinct from 'approved-ledger'
     or reviewed is null or new.field_values_snapshot->>'plotType' is distinct from deal.plot_type
     or new.field_values_snapshot->>'contractSite' is distinct from deal.sales_estate_key
     or reviewed::jsonb is distinct from expected then
    raise exception 'The saved plot terms changed or were not verified. Refresh the deal and preview the contract again.' using errcode='40001';
  end if;
  return new;
end;
$body$;
revoke all on function app_contract_issue_private.check_reviewed_catalog_terms_on_issue() from public, anon, authenticated;
create trigger contract_catalog_terms_on_issue before insert on public.contract_generations
for each row execute function app_contract_issue_private.check_reviewed_catalog_terms_on_issue();

commit;
