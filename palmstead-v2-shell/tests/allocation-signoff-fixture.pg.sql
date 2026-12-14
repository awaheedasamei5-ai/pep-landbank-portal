-- This schema is for a disposable database only. Load the captured production
-- routine definitions after these synthetic dependencies.
create schema auth;
create schema storage;
create schema app_allocation_private;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create function auth.uid() returns uuid language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table public.profiles (id uuid primary key, agent_key text, name text, role text, active boolean);
create table public.app_config (allocation_threshold_pct numeric);
create table public.leads (id uuid primary key, no_plots numeric, deleted_at timestamptz, agent_key text,
  amt_paid numeric not null default 600, grand_total numeric not null default 1000);
create table storage.buckets (id text primary key, public boolean not null);
create table storage.objects (bucket_id text references storage.buckets(id), name text, metadata jsonb, primary key (bucket_id, name));
alter table storage.objects enable row level security;
create table public.allocation_requests (
  id uuid primary key, lead_id uuid references public.leads(id), agent_key text, client_name text,
  status text not null check (status in ('Pending','Awaiting Authorization','Allocated','Cancelled')),
  plot_number text, note text, allocated_by text, resolved_at timestamptz,
  history jsonb not null default '[]', auth_doc_photo_path text, suggested_plots text,
  auth_doc_uploaded_by text, auth_doc_uploaded_at timestamptz, auth_doc_ai_status text,
  auth_doc_ai_note text, flag_reason text, flagged_by text, flagged_at timestamptz
);
create table public.plots (
  id bigint generated always as identity primary key, site text, plot_number text unique, plot_type text,
  status text, price numeric, client_name text, client_contact text, agent_key text, notes text,
  lead_id uuid references public.leads(id), updated_at timestamptz
);
create table public.contract_requests (
  id bigint generated always as identity primary key, lead_id uuid references public.leads(id),
  client_name text, requested_by text, requested_by_name text, note text, source text, status text default 'pending',
  created_at timestamptz not null default now(), contract_generation_id uuid
);
create table public.contract_generations (
  id uuid default gen_random_uuid() primary key,
  contract_request_id bigint references public.contract_requests(id),
  lead_id uuid references public.leads(id),
  pdf_storage_path text, generated_at timestamptz default now(), voided_at timestamptz
);
create table public.contracts (
  id uuid default gen_random_uuid() primary key, lead_id uuid references public.leads(id), voided_at timestamptz,
  created_at timestamptz default now(), created_by_name text
);
create table public.contract_share_links (
  id bigint generated always as identity primary key, contract_generation_id uuid references public.contract_generations(id),
  contract_id uuid references public.contracts(id),
  lead_id uuid not null references public.leads(id), storage_path text not null,
  token text not null unique default gen_random_uuid()::text, created_by text, created_at timestamptz default now()
);
create table public.audit_events (
  id bigint generated always as identity primary key, category text, event_type text, severity text,
  actor_key text, actor_name text, entity_type text, entity_id text, summary text, detail jsonb, source text
);
insert into public.profiles values
  ('10000000-0000-4000-8000-000000000001','fixture-manager','Fixture Manager','manager',true),
  ('10000000-0000-4000-8000-000000000002','fixture-owner','Fixture Owner','agent',true),
  ('10000000-0000-4000-8000-000000000003','fixture-other','Fixture Other','agent',true),
  ('10000000-0000-4000-8000-000000000004','fixture-inactive','Fixture Inactive','manager',false),
  ('10000000-0000-4000-8000-000000000005','elias','Fixture Allocator','agent',true);
insert into storage.buckets values ('allocation-auth-docs',false), ('unrelated-fixture',false);
insert into public.app_config values (30);
insert into public.leads (id,no_plots) select ('20000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  case when n in (2,3) then 1.5 else 1 end from generate_series(1,16) as n;
insert into public.allocation_requests(id,lead_id,agent_key,client_name,status,auth_doc_photo_path,suggested_plots)
select ('30000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  ('20000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'fixture-owner','Synthetic Client','Awaiting Authorization',
  case n when 4 then null when 6 then 'fixture/30000000-0000-4000-8000-000000000001.jpg'
    when 7 then 'fixture-owner/30000000-0000-4000-8000-000000000007.jpg'
    else 'fixture/30000000-0000-4000-8000-'||lpad(n::text,12,'0')||'.jpg' end,
  case n when 2 then 'B1,B2;B3,B4' when 3 then 'C1,C2' when 11 then 'B1,B3'
    when 12 then 'L1' else 'P'||n||',Alternate'||n end
from generate_series(1,16) as n;
update public.leads set deleted_at = '2026-12-01' where id = '20000000-0000-4000-8000-000000000009';
update public.allocation_requests set status='Pending' where id = '30000000-0000-4000-8000-000000000010';
insert into storage.objects
select case when right(id::text, 2)='16' then 'unrelated-fixture' else 'allocation-auth-docs' end, auth_doc_photo_path
from public.allocation_requests
where right(id::text, 2) not in ('04', '05', '06');
insert into public.plots (site,plot_number,plot_type,status)
select 'Fixture Estate', plot, 'Full Plot', case when plot='P15' then 'Allocated' else 'Available' end
from unnest(array['P1','B1','B2','B3','B4','C1','C2','P7','P8','P12','P13','P14','P15']) as plot;
