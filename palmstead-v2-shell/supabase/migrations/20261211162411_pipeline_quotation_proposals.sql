-- Proposed quotes sit alongside a lead; never post payments or recalculate its deal.
create table public.pipeline_quotation_proposals (
  id uuid primary key,
  lead_id uuid not null references public.leads(id) on delete cascade,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  snapshot jsonb not null check (octet_length(snapshot::text) <= 26000),
  total_minor numeric(24,0) not null,
  original_pdf bytea not null check (
    octet_length(original_pdf) between 12 and 1048576
    and substring(original_pdf from 1 for 5) = decode('255044462d', 'hex')
  ),
  original_sha256 text generated always as (encode(sha256(original_pdf), 'hex')) stored
);

create index pipeline_quotation_proposals_lead_created
  on public.pipeline_quotation_proposals(lead_id, created_at desc, id desc);
alter table public.pipeline_quotation_proposals enable row level security;

create policy pipeline_quotation_proposals_read on public.pipeline_quotation_proposals
for select to authenticated using (
  public.my_key() is not null and exists (
    select 1 from public.leads l
    where l.id = lead_id and l.deleted_at is null and (
      l.agent_key = public.my_key() or public.my_role() = 'manager'
      or (l.agent_key = 'company' and public.has_permission('company_leads.view'))
    )
  )
);

create policy pipeline_quotation_proposals_attach on public.pipeline_quotation_proposals
for insert to authenticated with check (
  auth.uid() = created_by and public.my_key() is not null and exists (
    select 1 from public.leads l
    where l.id = lead_id and l.deleted_at is null and (
      l.agent_key = public.my_key() or public.my_role() = 'manager'
    )
  )
);

revoke all on public.pipeline_quotation_proposals from public, anon, authenticated;
grant select on public.pipeline_quotation_proposals to authenticated;
grant insert (id, lead_id, snapshot, original_pdf) on public.pipeline_quotation_proposals to authenticated;

create function public.validate_pipeline_quotation_proposal()
returns trigger language plpgsql security invoker
set search_path = pg_catalog, public
as $$
declare
  item jsonb;
  v_total numeric := 0;
  v_charge numeric;
  v_upfront numeric;
  v_schedule numeric := 0;
  v_qty numeric;
  v_unit numeric;
  v_discount numeric;
  v_count integer;
  v_name text;
begin
  if jsonb_typeof(new.snapshot) is distinct from 'object'
     or octet_length(new.snapshot::text) > 26000
     or new.snapshot->>'version' is distinct from '1'
     or coalesce(new.snapshot->>'estate','') not in ('royal-palm','nova-royal')
     or jsonb_typeof(new.snapshot->'lines') is distinct from 'array'
     or jsonb_typeof(new.snapshot->'installments_minor') is distinct from 'array'
     or jsonb_typeof(new.snapshot->'client') is distinct from 'object'
  then raise exception 'Invalid quotation snapshot.' using errcode='22023'; end if;
  if jsonb_array_length(new.snapshot->'lines') not between 1 and 40
     or jsonb_array_length(new.snapshot->'installments_minor') > 36
     or length(coalesce(new.snapshot->'client'->>'phone','')) > 40
     or length(coalesce(new.snapshot->'client'->>'email','')) > 160
     or length(coalesce(new.snapshot->'client'->>'address','')) > 220
  then raise exception 'Invalid quotation details.' using errcode='22023'; end if;

  select l.name into v_name from public.leads l where l.id = new.lead_id and l.deleted_at is null;
  if v_name is null or new.snapshot->'client'->>'name' is distinct from v_name then
    raise exception 'Select the exact client record.' using errcode='22023';
  end if;
  for item in select value from jsonb_array_elements(new.snapshot->'lines') loop
    if jsonb_typeof(item) is distinct from 'object'
       or length(btrim(coalesce(item->>'label',''))) not between 1 and 80
       or coalesce(item->>'quantity','') !~ '^[1-9][0-9]{0,3}$'
       or coalesce(item->>'price_minor','') !~ '^[1-9][0-9]{0,13}$'
       or coalesce(item->>'discount_minor','') !~ '^(0|[1-9][0-9]{0,13})$'
    then raise exception 'Invalid quote line.' using errcode='22023'; end if;
    v_qty := (item->>'quantity')::numeric;
    v_unit := (item->>'price_minor')::numeric;
    v_discount := (item->>'discount_minor')::numeric;
    if v_discount > v_unit then raise exception 'Quote discount exceeds unit price.' using errcode='22023'; end if;
    v_total := v_total + v_qty * (v_unit - v_discount);
  end loop;

  if coalesce(new.snapshot->>'finance_charge_minor','') !~ '^(0|[1-9][0-9]{0,13})$'
     or coalesce(new.snapshot->>'deposit_minor','') !~ '^(0|[1-9][0-9]{0,13})$'
  then raise exception 'Invalid deposit or installment charge.' using errcode='22023'; end if;
  v_charge := (new.snapshot->>'finance_charge_minor')::numeric;
  v_upfront := (new.snapshot->>'deposit_minor')::numeric;
  v_count := jsonb_array_length(new.snapshot->'installments_minor');
  for item in select value from jsonb_array_elements(new.snapshot->'installments_minor') loop
    if coalesce(item #>> '{}','') !~ '^(0|[1-9][0-9]{0,21})$'
    then raise exception 'Invalid installment amount.' using errcode='22023'; end if;
    v_schedule := v_schedule + (item #>> '{}')::numeric;
  end loop;
  if (v_count=0 and (v_charge<>0 or v_upfront<>0))
     or (v_count>0 and (v_upfront>=v_total+v_charge or v_upfront+v_schedule<>v_total+v_charge))
  then raise exception 'Payment schedule does not match the quotation total.' using errcode='22023'; end if;
  new.total_minor := v_total+v_charge;
  return new;
end;
$$;
revoke all on function public.validate_pipeline_quotation_proposal() from public, anon, authenticated;
create trigger pipeline_quotation_proposals_validate
before insert on public.pipeline_quotation_proposals for each row execute function public.validate_pipeline_quotation_proposal();
