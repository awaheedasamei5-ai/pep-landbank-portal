#!/usr/bin/env bash
# Requires fresh disposable loopback PostgreSQL 17. No hosted database allowed.
set -euo pipefail
: "${DATABASE_URL:?Supply a fresh database on 127.0.0.1:29042/postgres}"
case "$DATABASE_URL" in postgresql://*@127.0.0.1:29042/postgres) ;; *) echo "Refusing non-fixture database"; exit 1 ;; esac
pg="${PGBIN:?Supply the local PG binaries path}"
sql(){ "$pg/psql" "$DATABASE_URL" -qAt -X -v ON_ERROR_STOP=1 "$@"; }
test "$(sql -c "select (to_regclass('public.payments') is null and to_regnamespace('auth') is null)::text")" = true
sql <<'SQL'
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('qa.actor_id',true),'')::uuid $$;
create function public.my_role() returns text language sql stable as $$ select nullif(current_setting('qa.actor_role',true),'') $$;
create function public.my_key() returns text language sql stable as $$ select nullif(current_setting('qa.actor_key',true),'') $$;
create function public.has_permission(wanted text) returns boolean language sql stable as $$
 select wanted='payments.view_all' and public.my_role()='manager' and current_setting('qa.restricted',true) is distinct from 'yes'
$$;
create function public.qa_fence(name text) returns text language plpgsql volatile as $$
begin
 if name = 'Fence fictional lead' and current_setting('qa.pause',true)='yes' then
   perform pg_advisory_xact_lock(8791207);
 end if;
 return name;
end $$;
create table public.qa_leads(id uuid primary key,name text);
insert into public.qa_leads values ('00100000-0000-4000-8000-000000000001','Fence fictional lead');
create view public.leads with (security_invoker=true) as select id, public.qa_fence(name) as name from public.qa_leads;
create table public.payments(id uuid primary key, lead_id uuid, payment_date date, agent_key text, amount numeric, payment_method text, status text, client_name text);
create table public.expenses(id uuid primary key, expense_date date, category text, amount numeric, payment_method text, status text, logged_by_name text, logged_by text);
grant usage on schema auth to authenticated, anon;
grant select on public.payments, public.expenses, public.qa_leads, public.leads to authenticated;
alter table public.payments enable row level security;
alter table public.expenses enable row level security;
-- Give fixture staff wide row-read permission on payments too, so the RPC
-- must still apply their explicit personal filter like the previous screen.
create policy payments_select on public.payments for select to authenticated using (public.my_role() = any(array['manager','agent']));
create policy expenses_select on public.expenses for select to authenticated using (public.my_role()='manager' or logged_by=public.my_key());
insert into public.payments
select ('cdf00000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,
 case when i=251 then '00100000-0000-4000-8000-000000000001'::uuid else null end,
 date '2026-12-05','alpha',100,'Cash','approved','Fictional'
from generate_series(1,251) as i;
insert into public.payments values ('9bd00000-0000-4000-8000-000000000001',null,'2026-12-05','beta',999,'Cash','approved','Other fixture');
insert into public.expenses values
 ('6bb00000-0000-4000-8000-000000000001','2026-12-05','Fixture',10,'cash','approved','Alpha fixture','alpha'),
 ('6bb00000-0000-4000-8000-000000000002','2026-12-05','Fixture',20,'cash','approved','Beta fixture','beta');
SQL
sql -f docs/prototypes/finance-ledger-snapshot-v1.sql
test "$(sql -c "select has_function_privilege('anon','public.finance_ledger_snapshot_v1(text,date,date,text)','execute')::text;")" = false
staff="set role authenticated; set qa.actor_id='f0000000-0000-4000-8000-000000000001'; set qa.actor_role='agent'; set qa.actor_key='alpha';"
manager="set role authenticated; set qa.actor_id='f0000000-0000-4000-8000-000000000002'; set qa.actor_role='manager'; set qa.actor_key='manager';"
snapshot="public.finance_ledger_snapshot_v1('payments','2026-12-01','2026-12-31','mine')"
test "$(sql -c "$staff select ($snapshot)->>'rowCount';")" = 251
test "$(sql -c "$manager select public.finance_ledger_snapshot_v1('expenses','2026-12-01','2026-12-31','company')->>'rowCount';")" = 2
test "$(sql -c "$staff select public.finance_ledger_snapshot_v1('expenses','2026-12-01','2026-12-31','mine')->>'rowCount';")" = 1
if sql -c "$staff select public.finance_ledger_snapshot_v1('payments','2026-12-01','2026-12-31','company');"; then exit 1; fi
if sql -c "$staff set qa.actor_role='client'; select $snapshot;"; then exit 1; fi
if sql -c "$staff set qa.actor_key=''; select $snapshot;"; then exit 1; fi
scratch="$(mktemp -d)"; writer_pid=; reader_pid=
trap 'for pid in "$writer_pid" "$reader_pid"; do [ -z "$pid" ] || kill "$pid" 2>/dev/null || true; done; rm -f "$scratch/writer" "$scratch/result"; rmdir "$scratch"' EXIT
mkfifo "$scratch/writer"
sql <"$scratch/writer" & writer_pid=$!
exec 4>"$scratch/writer"
printf '%s\n' 'select pg_advisory_lock(8791207);' >&4
wait_lock() {
  local wanted=$1
  for i in $(seq 1 45); do
    if [ "$(sql -c "select count(*) from pg_locks where locktype='advisory' and objid=8791207 and granted=$wanted")" = 1 ]; then return; fi
    sleep .075
  done
  echo "Timed out waiting for advisory lock granted=$wanted"; return 1
}
wait_lock true
read_amount="with result as materialized (select $snapshot as payload)
select (payload->>'rowCount')||'|'||sum((r->>'amount')::numeric)||'|'||min((r->>'amount')::numeric)||'|'||max((r->>'amount')::numeric)
from result cross join lateral jsonb_array_elements(payload->'rows') r group by payload->>'rowCount';"
sql -c "$staff set qa.pause='yes'; $read_amount" >"$scratch/result" & reader_pid=$!
wait_lock false
printf '%s\n' "begin; update public.payments set amount=case when lead_id is null then 150 else 50 end where id in ('cdf00000-0000-4000-8000-000000000001','cdf00000-0000-4000-8000-000000000251'); commit; select pg_advisory_unlock(8791207);" >&4
exec 4>&-
wait "$writer_pid"; writer_pid=
wait "$reader_pid"; reader_pid=
test "$(cat "$scratch/result")" = '251|25100|100|100'
test "$(sql -c "$staff $read_amount")" = '251|25100|50|150'

sql -c "insert into public.payments select ('aaa00000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,null,date '2026-12-05','alpha',100,'Cash','approved','Fiction only' from generate_series(252,12000) i;"
test "$(sql -c "$staff select ($snapshot)->>'rowCount';")" = 12000
sql -c "insert into public.payments values ('ded00000-0000-4000-8000-000000000001',null,'2026-12-05','alpha',100,'Cash','approved','Fiction only');"
if sql -c "$staff select $snapshot;"; then exit 1; fi
echo 'PASS: exact RPC uses one committed revision, respects scope, and refuses truncated oversized reads'
