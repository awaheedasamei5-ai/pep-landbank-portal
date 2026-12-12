-- ISOLATED PROTOTYPE ONLY. Do not apply to production without reviewing
-- roles, payload limits, production data volume, and the rollout plan.
begin;

create function public.finance_ledger_snapshot_v1(
  p_kind text, p_from date, p_to date, p_scope text
) returns jsonb
language plpgsql stable security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  actor_role text := public.my_role();
  actor_key text := public.my_key();
  owner_key text;
  row_limit integer := 12000;
  payload jsonb;
  included integer;
begin
  -- Do not let a stale UI or a client-supplied key expand the scope.
  if auth.uid() is null or actor_key is null or btrim(actor_key) = ''
     or actor_key = 'company' or actor_role is null then
    raise exception 'Finance report access is unavailable' using errcode = '42501';
  end if;
  if p_scope = 'company' and actor_role = 'manager' then
    owner_key := null;
  elsif p_scope = 'mine' and actor_role = 'agent' then
    owner_key := actor_key;
  else
    raise exception 'Finance report access is unavailable' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('payments', 'expenses')
     or p_from is null or p_to is null or p_from > p_to
     or p_from < date '1900-01-01' or p_to > date '9999-12-31' or (p_to - p_from) > 3660 then
    raise exception 'Choose a valid Finance report date range of up to ten years' using errcode = '22023';
  end if;

  -- The company report must not label an owner-only ledger as company-wide
  -- if the Manager has lost the existing all-payments read permission.
  if p_scope = 'company' and p_kind = 'payments'
     and not coalesce(public.has_permission('payments.view_all'), false) then
    raise exception 'Company payment report access is unavailable' using errcode = '42501';
  end if;

  -- One bounded statement returns the ordered source rows and their count
  -- under the caller's existing RLS visibility; no separate HTTP pages.
  -- Finance's previous report filters are identical, including staff owner
  -- filters stricter than RLS and the optional RLS-filtered lead display name.
  if p_kind = 'payments' then
    with ledger as materialized (
      select p.id, p.payment_date, p.agent_key, p.amount, p.payment_method,
             p.status, coalesce(l.name, p.client_name, 'Unknown') as lead_name
      from public.payments p left join public.leads l on l.id = p.lead_id
      where p.payment_date between p_from and p_to and (owner_key is null or p.agent_key = owner_key)
      order by p.payment_date, p.id limit row_limit + 1
    )
    select count(*)::integer,
      case when count(*) <= row_limit then coalesce(jsonb_agg(
        jsonb_build_object('id', id, 'paymentDate', payment_date, 'agentKey', agent_key,
          'amount', amount, 'paymentMethod', payment_method, 'status', status, 'leadName', lead_name)
        order by payment_date, id), '[]'::jsonb) end
    into included, payload from ledger;
  else
    with ledger as materialized (
      select e.id, e.expense_date, e.category, e.amount, e.payment_method,
             e.status, e.logged_by_name, e.logged_by
      from public.expenses e
      where e.expense_date between p_from and p_to and (owner_key is null or e.logged_by = owner_key)
      order by e.expense_date, e.id limit row_limit + 1
    )
    select count(*)::integer,
      case when count(*) <= row_limit then coalesce(jsonb_agg(
        jsonb_build_object('id', id, 'expenseDate', expense_date, 'category', category,
          'amount', amount, 'paymentMethod', payment_method, 'status', status,
          'loggedByName', logged_by_name, 'ownerKey', logged_by)
        order by expense_date, id), '[]'::jsonb) end
    into included, payload from ledger;
  end if;
  if included > row_limit or payload is null or octet_length(payload::text) > 5242880 then
    raise exception 'This Finance report is too large; choose a shorter date range' using errcode = '54000';
  end if;
  return jsonb_build_object('format', 1, 'kind', p_kind, 'scope', p_scope,
     'from', p_from, 'to', p_to, 'ownerKey', owner_key, 'rowCount', included, 'rows', payload);
end;
$$;

revoke all on function public.finance_ledger_snapshot_v1(text,date,date,text) from public, anon, authenticated, service_role;
grant execute on function public.finance_ledger_snapshot_v1(text,date,date,text) to authenticated;

commit;
