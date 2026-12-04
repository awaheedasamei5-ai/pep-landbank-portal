-- Transport is a separate allowance plan. This migration records targets only:
-- no payroll, vault, expense or payment posting occurs here.
create table public.finance_transport_target_versions (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id),
  effective_month date not null,
  amount_pesewas bigint not null check (amount_pesewas between 0 and 1000000000000),
  version integer not null check (version > 0),
  reason text not null default '' check (length(reason) <= 500),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  constraint finance_transport_month_first_day
    check (extract(day from effective_month) = 1),
  constraint finance_transport_revised_reason
    check (version = 1 or length(trim(reason)) >= 8),
  unique (profile_id, effective_month, version)
);

create index finance_transport_target_lookup
  on public.finance_transport_target_versions (profile_id, effective_month desc, version desc);

alter table public.finance_transport_target_versions enable row level security;
revoke all on public.finance_transport_target_versions from public, anon, authenticated;
grant select on public.finance_transport_target_versions to authenticated;

create or replace function public.finance_transport_can_manage()
returns boolean language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.active is true
      and (
        p.role = 'manager'
        or exists (
          select 1 from public.finance_role_assignments a
          where a.profile_id = p.id and a.revoked_at is null
            and a.finance_role in ('finance_head', 'payroll_admin')
        )
      )
  );
$$;
revoke all on function public.finance_transport_can_manage() from public, anon;
grant execute on function public.finance_transport_can_manage() to authenticated;

create policy finance_transport_targets_manager_read
  on public.finance_transport_target_versions for select to authenticated
  using ((select public.finance_transport_can_manage()));

create or replace function public.finance_set_transport_target(
  p_profile_id uuid, p_effective_month date, p_amount_pesewas bigint, p_reason text default ''
)
returns uuid language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_version integer;
  v_id uuid;
begin
  if v_actor is null or not public.finance_transport_can_manage() then
    raise exception 'Transport target management requires an active finance approver'
      using errcode = '42501';
  end if;
  if p_profile_id is null or not exists (
    select 1 from public.profiles p where p.id = p_profile_id
      and p.active is true and p.agent_key is not null
  ) then
    raise exception 'Choose an active staff member' using errcode = '23514';
  end if;
  if p_effective_month is null or extract(day from p_effective_month) <> 1
    or p_effective_month < date '2020-01-01'
    or p_amount_pesewas is null or p_amount_pesewas < 0
    or p_amount_pesewas > 1000000000000
    or length(coalesce(p_reason, '')) > 500 then
    raise exception 'Enter a valid month, amount and reason' using errcode = '23514';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('transport:' || p_profile_id::text || ':' || p_effective_month::text, 0)
  );
  select coalesce(max(t.version), 0) + 1 into v_version
  from public.finance_transport_target_versions t
  where t.profile_id = p_profile_id and t.effective_month = p_effective_month;
  if v_version > 1 and length(trim(coalesce(p_reason, ''))) < 8 then
    raise exception 'Explain the target revision in at least 8 characters' using errcode = '23514';
  end if;
  if v_version > 1 and exists (
    select 1 from public.finance_transport_target_versions t
    where t.profile_id = p_profile_id and t.effective_month = p_effective_month
      and t.version = v_version - 1 and t.amount_pesewas = p_amount_pesewas
  ) then
    raise exception 'The target is already set to this amount' using errcode = '23514';
  end if;
  insert into public.finance_transport_target_versions
    (profile_id, effective_month, amount_pesewas, version, reason, created_by)
  values (p_profile_id, p_effective_month, p_amount_pesewas, v_version,
    trim(coalesce(p_reason, '')), v_actor)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.finance_set_transport_target(uuid,date,bigint,text) from public, anon;
grant execute on function public.finance_set_transport_target(uuid,date,bigint,text) to authenticated;

