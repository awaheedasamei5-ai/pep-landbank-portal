#!/usr/bin/env bash
set -euo pipefail
umask 077
repo="$(realpath "$1")"
# The captured catalog includes the confirmation, reassignment and reversal routines.
audit_root="$(realpath "$2")"
native="$(realpath "$3")"
client="$(realpath "$4")"
run_dir="$(mktemp -d /tmp/palmstead-signoff.XXXXXX)"
trap '"$native/pg_ctl" -D "$run_dir/db" -m fast stop >/dev/null 2>&1 || true; rm -rf -- "$run_dir"' EXIT
"$native/initdb" -U postgres -A trust -D "$run_dir/db" --no-locale >"$run_dir/init.log" 2>&1 || { cat "$run_dir/init.log"; exit 1; }
"$native/pg_ctl" -D "$run_dir/db" -o "-h 127.0.0.1 -p 55476 -c unix_socket_directories='' -c dynamic_shared_memory_type=mmap -c shared_buffers=16MB" -l "$run_dir/server.log" -w start || { cat "$run_dir/server.log"; exit 1; }
pg=("$client/psql" -X -h 127.0.0.1 -p 55476 -U postgres -v ON_ERROR_STOP=1)
dump=("$client/pg_dump" -h 127.0.0.1 -p 55476 -U postgres)
"${pg[@]}" -d postgres -f "$repo/tests/allocation-signoff-fixture.pg.sql" -f "$audit_root/catalog.sql" >"$run_dir/setup.log"
"${pg[@]}" -d postgres <<'SQL'
grant usage on schema public,auth to anon,authenticated;
grant execute on function public.confirm_allocation(uuid,text,text) to anon,authenticated;
create function public.has_permission(permission text) returns boolean language sql stable
as $$ select permission = 'allocations.manage'
  and (coalesce(public.my_role()='manager',false) or coalesce(public.my_key()='elias',false)) $$;
alter table public.allocation_requests enable row level security;
grant select,update on public.allocation_requests to authenticated;
create policy fixture_alloc_sel on public.allocation_requests for select to authenticated
using ((agent_key = public.my_key()) or public.has_permission('allocations.manage'));
create policy fixture_alloc_upd on public.allocation_requests for update to authenticated
using ((agent_key = public.my_key()) or public.has_permission('allocations.manage'))
with check ((agent_key = public.my_key()) or public.has_permission('allocations.manage'));
grant usage on schema storage to authenticated;
grant select,insert,update on storage.objects to authenticated;
create policy fixture_attachment_select on storage.objects for select to authenticated
using (bucket_id = 'allocation-auth-docs' and split_part(name, '/', 1) = public.my_key());
create policy fixture_attachment_insert on storage.objects for insert to authenticated
with check (bucket_id = 'allocation-auth-docs' and split_part(name, '/', 1) = public.my_key());
create database restored_signoff;
SQL
"${dump[@]}" -Fc --file "$run_dir/checkpoint.dump" postgres
sha256sum "$run_dir/checkpoint.dump" | cut -d' ' -f1
printf 'Synthetic evidence fixture.\n' > "$run_dir/signed-object"
mkdir "$run_dir/recovered-objects"
tar -C "$run_dir" -cf "$run_dir/private-objects.tar" signed-object
start_restore=$(date +%s%N)
"$client/pg_restore" -h 127.0.0.1 -p 55476 -U postgres --exit-on-error --dbname restored_signoff "$run_dir/checkpoint.dump"
tar -C "$run_dir/recovered-objects" -xf "$run_dir/private-objects.tar"
cmp "$run_dir/signed-object" "$run_dir/recovered-objects/signed-object"
echo "Synthetic database and private-object recovery verified in $((($(date +%s%N) - start_restore)/1000000)) ms"
fingerprint_sql="select md5(string_agg(item, ',' order by item)) from (select to_jsonb(a)::text as item from public.allocation_requests a union all select to_jsonb(p)::text from public.plots p union all select to_jsonb(o)::text from storage.objects o union all select pg_get_functiondef('public.confirm_allocation(uuid,text,text)'::regprocedure)) t;"
fingerprint() { "${pg[@]}" -d "$1" -Atqc "$fingerprint_sql"; }
[[ "$(fingerprint postgres)" == "$(fingerprint restored_signoff)" ]]
echo 'Restored allocation, inventory, attachment and routine fingerprint matches baseline.'
target=(-d restored_signoff)
"${pg[@]}" "${target[@]}" -f "$repo/supabase/migrations/20261213150620_require_allocation_signoff_evidence.sql" \
  -f "$repo/supabase/migrations/20261213153110_preserve_confirmed_allocation_evidence.sql" \
  -f "$repo/supabase/migrations/20261213154121_retain_reversed_allocation_evidence.sql" \
  -f "$repo/supabase/migrations/20261213161526_retire_authorization_on_allocation_sendback.sql" \
  -f "$repo/supabase/migrations/20261213170950_bind_allocation_evidence_to_review.sql" \
  -f "$repo/supabase/migrations/20261213224751_confirm_current_allocation_review.sql"
"${pg[@]}" "${target[@]}" <<'SQL'
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',false);
do $$
begin
  update public.allocation_requests set status='Allocated',plot_number='P7'
    where id='30000000-0000-4000-8000-000000000007';
  raise exception 'A client write must enter the normal confirmation workflow';
exception when insufficient_privilege then
  if sqlerrm <> 'Confirm the allocation through the sign-off workflow.' then raise; end if;
end $$;
reset role;
SQL
# Hold the synthetic lead lock on one connection, then confirm from another.
"${pg[@]}" "${target[@]}" -c "begin; select id from public.leads where id='20000000-0000-4000-8000-000000000013' for update; select pg_sleep(3); rollback" >"$run_dir/lock.log" &
locker=$!
for attempt in {1..40}; do
  if [[ "$("${pg[@]}" "${target[@]}" -Atqc "select exists(select 1 from pg_stat_activity where pid<>pg_backend_pid() and wait_event='PgSleep')")" == t ]]; then break; fi
  sleep .05
done
"${pg[@]}" "${target[@]}" <<'SQL'
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
do $$
begin
  perform public.confirm_allocation('30000000-0000-4000-8000-000000000013','P13',null);
  raise exception 'Expected confirmation to wait for a fresh client record';
exception when lock_not_available then
  if position('Refresh and try again' in sqlerrm)=0 then raise; end if;
end $$;
SQL
wait "$locker"

# On a separate connection, finish a photo replacement while confirmation
# waits on the same row. The old photo must be refused after the lock clears.
"${pg[@]}" "${target[@]}" -c "begin; update public.allocation_requests set auth_doc_photo_path='fixture/30000000-0000-4000-8000-000000000013-40000000-0000-4000-8000-000000000005.jpg' where id='30000000-0000-4000-8000-000000000013'; select pg_sleep(3); commit" >"$run_dir/photo-replacement.log" &
replacing_photo=$!
for attempt in {1..40}; do
  if [[ "$("${pg[@]}" "${target[@]}" -Atqc "select exists(select 1 from pg_stat_activity where pid<>pg_backend_pid() and wait_event='PgSleep')")" == t ]]; then break; fi
  sleep .05
done
"${pg[@]}" "${target[@]}" <<'SQL'
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
do $$
begin
  perform public.confirm_current_allocation_review('30000000-0000-4000-8000-000000000013','P13',null,null,
    'fixture/30000000-0000-4000-8000-000000000013.jpg');
  raise exception 'Concurrent photo replacement must invalidate the old confirmation';
exception when check_violation then
  if position('allocation review changed' in sqlerrm)=0 then raise; end if;
end $$;
SQL
wait "$replacing_photo"
"${pg[@]}" "${target[@]}" -c "update public.allocation_requests set auth_doc_photo_path='fixture/30000000-0000-4000-8000-000000000013.jpg' where id='30000000-0000-4000-8000-000000000013'"

"${pg[@]}" "${target[@]}" -c 'begin' \
  -f "$repo/supabase/migrations/20261213225635_retire_legacy_allocation_confirmation.sql" \
  -f "$repo/supabase/migrations/20261213230647_require_fresh_signoff_for_plot_changes.sql" \
  -f "$repo/tests/allocation-legacy-confirmation.pg.sql" \
  -f "$repo/tests/allocation-contract-handoff-baseline.pg.sql" \
  -f "$repo/supabase/migrations/20261213232857_retire_reversed_allocation_contract_requests.sql" \
  -f "$repo/tests/allocation-reassignment-signoff.pg.sql" \
  -f "$repo/supabase/migrations/20261214054627_guard_contract_delivery_after_allocation_changes.sql" \
  -f "$repo/tests/allocation-contract-delivery.pg.sql" \
  -f "$repo/supabase/migrations/20261214061919_recover_issued_contract_share_link.sql" \
  -c "set local fixture.revoke_issued_link = 'false'" \
  -f "$repo/tests/contract-issuance-link-revocation.pg.sql" \
  -f "$repo/supabase/migrations/20261214091125_revoke_links_for_removed_contract_issuance.sql" \
  -c "set local fixture.revoke_issued_link = 'true'" \
  -f "$repo/tests/contract-issuance-link-revocation.pg.sql" \
  -f "$repo/tests/allocation-contract-share-recovery.pg.sql" \
  -c "set local fixture.revoke_legacy_contract_link = 'false'" \
  -f "$repo/tests/legacy-contract-link-revocation.pg.sql" \
  -f "$repo/supabase/migrations/20261214100823_revoke_ambiguous_legacy_contract_links.sql" \
  -c "set local fixture.revoke_legacy_contract_link = 'true'" \
  -f "$repo/tests/legacy-contract-link-revocation.pg.sql" \
  -f "$repo/supabase/migrations/20261214123446_review_blocked_legacy_contract_link.sql" \
  -f "$repo/tests/legacy-contract-link-review.pg.sql" \
  -f "$repo/supabase/migrations/20261214144443_withdraw_legacy_contract_link_review.sql" \
  -f "$repo/supabase/migrations/20261214150444_expose_legacy_contract_review_audit.sql" \
  -f "$repo/tests/legacy-contract-link-withdrawal.pg.sql" \
  -f "$repo/supabase/migrations/20261214152415_replace_withdrawn_legacy_contract_link.sql" \
  -f "$repo/supabase/migrations/20261214153204_revoke_legacy_contract_replacement_link.sql" \
  -f "$repo/supabase/migrations/20261214163843_check_contract_links_at_sms_dispatch.sql" \
  -f "$repo/tests/legacy-contract-link-replacement.pg.sql" \
  -f "$repo/tests/allocation-contract-handoff.pg.sql" -c 'rollback'

"${pg[@]}" "${target[@]}" -f "$repo/tests/allocation-signoff-rpc.pg.sql"
echo 'Production routine and existing trigger replay passed. Scoped code rollback preserved synthetic business results.'
