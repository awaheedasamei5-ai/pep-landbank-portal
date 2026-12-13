-- Stored generated columns are recomputed after BEFORE triggers. Exclude variance
-- while checking that the physical evidence itself was not changed by a review.
create or replace function app_finance_private.guard_cash_count_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op='DELETE' then raise exception 'Cash count evidence cannot be deleted.' using errcode='42501'; end if;
  if (to_jsonb(new)-'status'-'reviewed_at'-'reviewed_by'-'review_reason'-'variance')
      is distinct from (to_jsonb(old)-'status'-'reviewed_at'-'reviewed_by'-'review_reason'-'variance')
    or old.status<>'submitted' or new.status not in ('signed','voided') then
    raise exception 'Cash count evidence is immutable; void an open count and recount.' using errcode='42501';
  end if;
  return new;
end;
$$;
revoke all on function app_finance_private.guard_cash_count_change() from public,anon,authenticated;

