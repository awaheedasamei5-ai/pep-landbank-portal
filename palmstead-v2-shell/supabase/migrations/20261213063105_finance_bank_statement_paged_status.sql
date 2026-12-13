-- Keep the register's status work bounded to the visible page of statements.
create or replace function public.finance_bank_statement_status_for(p_ids uuid[])
returns table(statement_id uuid, total_rows bigint, unresolved_rows bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.finance_can_view_treasury() then
    raise exception 'Finance access required.' using errcode='42501';
  end if;
  if coalesce(cardinality(p_ids), 0) > 20 then
    raise exception 'At most 20 statement IDs may be requested.' using errcode='22023';
  end if;
  return query
    select s.id, count(l.id), count(l.id) filter (where l.matched_vault_line_id is null)
    from public.finance_bank_statements s
    left join public.finance_bank_statement_lines l on l.statement_id = s.id
    where s.id = any(p_ids)
    group by s.id;
end;
$$;
revoke all on function public.finance_bank_statement_status_for(uuid[]) from public, anon;
grant execute on function public.finance_bank_statement_status_for(uuid[]) to authenticated;

