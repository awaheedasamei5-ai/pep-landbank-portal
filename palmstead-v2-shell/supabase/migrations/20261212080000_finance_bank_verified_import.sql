-- This entry point is called only by the server after it downloads, parses and
-- hashes the private CSV. Browser clients cannot supply arbitrary imported rows.
create function public.finance_import_bank_statement_verified(
  p_actor uuid, p_vault_id uuid, p_period_start date, p_period_end date,
  p_opening_balance numeric, p_closing_balance numeric,
  p_source_name text, p_source_sha256 text, p_source_object_path text, p_lines jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_row jsonb; v_count integer := 0;
declare v_total numeric(18,2) := 0; v_amount numeric(18,2); v_date date;
begin
  if p_actor is null or not exists (
    select 1 from public.profiles p where p.id = p_actor and p.active
      and (p.role = 'manager' or exists (
        select 1 from public.finance_role_assignments a
        where a.profile_id = p.id and a.revoked_at is null
          and a.finance_role in ('finance_head', 'finance_operator')
      ))
  ) then
    raise exception 'Management or an assigned Finance reconciler is required.' using errcode='42501';
  end if;
  if p_vault_id is null or p_period_start is null or p_period_end is null or p_period_start > p_period_end
    or p_opening_balance is null or p_closing_balance is null
    or round(p_opening_balance,2) <> p_opening_balance or round(p_closing_balance,2) <> p_closing_balance
    or length(btrim(coalesce(p_source_name,''))) not between 3 and 180
    or coalesce(p_source_sha256,'') !~ '^[0-9a-f]{64}$'
    or p_source_object_path !~ ('^' || p_actor::text || '/[0-9a-f-]{36}\.csv$')
    or jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'Statement details, private source or CSV rows are invalid.' using errcode='22023';
  end if;
  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'finance-bank-statements' and o.name = p_source_object_path
  ) then
    raise exception 'Upload the private source CSV before importing.' using errcode='22023';
  end if;
  if jsonb_array_length(p_lines) not between 1 and 500 then
    raise exception 'A statement needs 1 to 500 transaction rows.' using errcode='22023';
  end if;
  perform 1 from public.finance_vaults where id = p_vault_id and kind = 'bank' and active;
  if not found then raise exception 'Choose an active bank vault.' using errcode='22023'; end if;
  for v_row in select value from jsonb_array_elements(p_lines) loop
    v_count := v_count + 1;
    if jsonb_typeof(v_row) <> 'object' or (v_row->>'date') !~ '^\d{4}-\d{2}-\d{2}$'
      or (v_row->>'amount') !~ '^-?\d{1,15}\.\d{2}$'
      or length(btrim(coalesce(v_row->>'description',''))) not between 2 and 500
      or length(coalesce(v_row->>'reference','')) > 200 then
      raise exception 'Invalid statement row %.', v_count using errcode='22023';
    end if;
    v_date := (v_row->>'date')::date; v_amount := (v_row->>'amount')::numeric(18,2);
    if v_date < p_period_start or v_date > p_period_end or v_amount = 0 then
      raise exception 'Statement row % is outside the period or has zero amount.', v_count using errcode='22023';
    end if;
    v_total := v_total + v_amount;
  end loop;
  if p_opening_balance + v_total <> p_closing_balance then
    raise exception 'Opening balance plus statement movements must equal closing balance.' using errcode='22023';
  end if;
  insert into public.finance_bank_statements
    (vault_id,period_start,period_end,opening_balance,closing_balance,source_name,source_sha256,source_object_path,imported_by)
  values
    (p_vault_id,p_period_start,p_period_end,p_opening_balance,p_closing_balance,btrim(p_source_name),p_source_sha256,p_source_object_path,p_actor)
  returning id into v_id;
  insert into public.finance_bank_statement_lines(statement_id,row_number,transaction_date,description,reference,amount)
  select v_id,ordinality,(value->>'date')::date,btrim(value->>'description'),coalesce(btrim(value->>'reference'),''),(value->>'amount')::numeric(18,2)
  from jsonb_array_elements(p_lines) with ordinality;
  return v_id;
end;
$$;
revoke all on function public.finance_import_bank_statement_verified(uuid,uuid,date,date,numeric,numeric,text,text,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.finance_import_bank_statement_verified(uuid,uuid,date,date,numeric,numeric,text,text,text,jsonb)
  to service_role;

