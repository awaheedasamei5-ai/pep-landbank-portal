-- Bearer links contain only a random token. Store its hash, never the SMS token.
create table public.sales_daily_digest_pdf_links (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.sales_daily_digest_runs(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '90 days'),
  revoked_at timestamptz,
  check (expires_at > created_at)
);
create index sales_daily_digest_pdf_links_run_idx on public.sales_daily_digest_pdf_links(run_id);
alter table public.sales_daily_digest_pdf_links enable row level security;
revoke all on public.sales_daily_digest_pdf_links from public, anon, authenticated;
grant select, insert, update, delete on public.sales_daily_digest_pdf_links to service_role;

create or replace function public.revoke_sales_daily_digest_pdf_links(p_run uuid)
returns integer language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_count integer;
begin
  if not exists (select 1 from public.profiles where id = (select auth.uid()) and active and role = 'manager')
    then raise exception 'Active Management required' using errcode = '42501';
  end if;
  update public.sales_daily_digest_pdf_links set revoked_at = now()
  where run_id = p_run and revoked_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.revoke_sales_daily_digest_pdf_links(uuid) from public, anon, authenticated;
grant execute on function public.revoke_sales_daily_digest_pdf_links(uuid) to authenticated;
