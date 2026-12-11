-- Server-side totals and candidate search avoid client row caps misreporting clearance.
create or replace function public.finance_bank_statement_status()
returns table(statement_id uuid,total_rows bigint,unresolved_rows bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.finance_can_view_treasury() then
    raise exception 'Finance access required.' using errcode='42501'; end if;
  return query select s.id,count(l.id),count(l.id) filter(where l.matched_vault_line_id is null)
    from public.finance_bank_statements s
    left join public.finance_bank_statement_lines l on l.statement_id=s.id
    group by s.id;
end;
$$;
revoke all on function public.finance_bank_statement_status() from public, anon;
grant execute on function public.finance_bank_statement_status() to authenticated;

create or replace function public.finance_bank_match_candidates(p_statement_line_id uuid)
returns table(id uuid,posted_at timestamptz,evidence_reference text)
language plpgsql stable security definer set search_path = '' as $$
declare v_statement_line public.finance_bank_statement_lines%rowtype; v_vault_id uuid;
begin
  if not public.finance_can_view_treasury() then
    raise exception 'Finance access required.' using errcode='42501'; end if;
  select * into v_statement_line from public.finance_bank_statement_lines where finance_bank_statement_lines.id=p_statement_line_id;
  if v_statement_line.id is null or v_statement_line.matched_vault_line_id is not null then return; end if;
  select vault_id into v_vault_id from public.finance_bank_statements where finance_bank_statements.id=v_statement_line.statement_id;
  return query select l.id,j.posted_at,j.evidence_reference
    from public.finance_vault_lines l
    join public.finance_vault_journals j on j.id=l.journal_id
    where l.vault_id=v_vault_id
      and (case when l.side='debit' then l.amount else -l.amount end)=v_statement_line.amount
      and abs(j.posted_at::date-v_statement_line.transaction_date)<=31
      and not exists(select 1 from public.finance_bank_statement_lines other where other.matched_vault_line_id=l.id)
    order by abs(j.posted_at::date-v_statement_line.transaction_date),j.posted_at desc
    limit 100;
end;
$$;
revoke all on function public.finance_bank_match_candidates(uuid) from public, anon;
grant execute on function public.finance_bank_match_candidates(uuid) to authenticated;

