-- Preserve the source vault on each case so vault filtering happens before pagination.
alter table public.finance_cash_variance_cases add column vault_id uuid references public.finance_vaults(id);
update public.finance_cash_variance_cases k set vault_id=c.vault_id
  from public.finance_cash_counts c where c.id=k.count_id;
alter table public.finance_cash_variance_cases alter column vault_id set not null;
create index finance_cash_variance_vault_queue on public.finance_cash_variance_cases(vault_id,status,opened_at desc);
drop policy finance_cash_variance_case_read on public.finance_cash_variance_cases;
create policy finance_cash_variance_case_read on public.finance_cash_variance_cases for select to authenticated
  using (app_finance_private.can_read_cash_count(vault_id));

create or replace function app_finance_private.check_cash_variance_vault()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists(select 1 from public.finance_cash_counts c
    where c.id=new.count_id and c.vault_id=new.vault_id and c.status='signed' and c.variance<>0) then
    raise exception 'A variance case requires a signed difference for the same vault.' using errcode='22023';
  end if;
  return new;
end;
$$;
create trigger finance_cash_variance_vault_check before insert on public.finance_cash_variance_cases
  for each row execute function app_finance_private.check_cash_variance_vault();
revoke all on function app_finance_private.check_cash_variance_vault() from public,anon,authenticated;

create or replace function app_finance_private.open_cash_variance_case()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_case uuid;
begin
  if new.status='signed' and new.variance<>0 and old.status='submitted' then
    insert into public.finance_cash_variance_cases(count_id,vault_id) values(new.id,new.vault_id)
      on conflict (count_id) do nothing returning id into v_case;
    if v_case is not null then
      insert into public.finance_cash_variance_events(case_id,action,actor,note)
        values(v_case,'opened',new.reviewed_by,
          'Signed cash count differs from the captured book balance. ' ||
          coalesce(nullif(btrim(new.review_reason),''),'Independent review recorded.'));
    end if;
  end if;
  return new;
end;
$$;
revoke all on function app_finance_private.open_cash_variance_case() from public,anon,authenticated;

-- Include the counter's ID so the client can hide an ineligible self-review action.
create or replace function public.finance_cash_variance_detail(p_case_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_case public.finance_cash_variance_cases%rowtype;
declare v_origin public.finance_cash_counts%rowtype; v_events jsonb;
begin
  if v_actor is null or not exists(select 1 from public.profiles p where p.id=v_actor and p.active) then
    raise exception 'Active staff account required.' using errcode='42501'; end if;
  select * into v_case from public.finance_cash_variance_cases where id=p_case_id;
  if v_case.id is null then raise exception 'Investigation not found.' using errcode='22023'; end if;
  select * into v_origin from public.finance_cash_counts where id=v_case.count_id;
  if not app_finance_private.can_read_cash_count(v_case.vault_id) then
    raise exception 'Investigation access denied.' using errcode='42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('action',e.action,'at',e.at,
    'actor',coalesce(p.name,'Finance user'),'note',e.note) order by e.id),'[]'::jsonb)
    into v_events from public.finance_cash_variance_events e
    left join public.profiles p on p.id=e.actor where e.case_id=p_case_id;
  return jsonb_build_object('id',v_case.id,'status',v_case.status,'opened_at',v_case.opened_at,
    'closed_at',v_case.closed_at,'closer',(select p.name from public.profiles p where p.id=v_case.closed_by),
    'resolution_reason',v_case.resolution_reason,'original_counter_id',v_origin.counted_by,
    'original',public.finance_cash_count_detail(v_case.count_id),
    'followup',case when v_case.resolution_count_id is null then null
      else public.finance_cash_count_detail(v_case.resolution_count_id) end,
    'events',v_events);
end;
$$;
revoke all on function public.finance_cash_variance_detail(uuid) from public,anon;
grant execute on function public.finance_cash_variance_detail(uuid) to authenticated;

