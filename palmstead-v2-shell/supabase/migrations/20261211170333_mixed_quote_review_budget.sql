-- Usage counts only; no quotation values or model responses are stored here.
create table public.mixed_quote_review_usage (
  usage_day date not null,
  actor_id uuid not null,
  used integer not null check (used between 1 and 10),
  primary key (usage_day, actor_id)
);
alter table public.mixed_quote_review_usage enable row level security;
revoke all on public.mixed_quote_review_usage from public, anon, authenticated;

create function public.claim_mixed_quote_review(p_actor uuid)
returns boolean language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_day date := timezone('Africa/Accra', now())::date;
  v_existing integer;
begin
  if not exists (select 1 from public.profiles where id=p_actor and active is true and role in ('agent','manager')) then return false; end if;
  -- Serialize the small shared daily allowance, including concurrent staff.
  perform pg_advisory_xact_lock(624881, 11026);
  select used into v_existing from public.mixed_quote_review_usage where usage_day=v_day and actor_id=p_actor;
  if coalesce(v_existing,0)>=10 or
     (select coalesce(sum(used),0) from public.mixed_quote_review_usage where usage_day=v_day)>=80
     then return false; end if;

  insert into public.mixed_quote_review_usage(usage_day,actor_id,used)
  values(v_day,p_actor,1)
  on conflict(usage_day,actor_id) do update set used = mixed_quote_review_usage.used+1;
  if not exists(select 1 from public.mixed_quote_review_usage where usage_day=v_day and (actor_id<>p_actor or used<>1)) then
    delete from public.mixed_quote_review_usage where usage_day < v_day - 30;
  end if;
  return true;
end;
$$;
revoke all on function public.claim_mixed_quote_review(uuid) from public, anon, authenticated;
grant execute on function public.claim_mixed_quote_review(uuid) to service_role;
