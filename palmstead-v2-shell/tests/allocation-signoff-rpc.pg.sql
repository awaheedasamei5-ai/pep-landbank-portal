-- Run in the synthetic fixture after installing the candidate migration.
\pset tuples_only on

create function public.fixture_signoff(number int, choice text) returns jsonb
language sql security invoker as $$
  select public.confirm_allocation(('30000000-0000-4000-8000-'||lpad(number::text,12,'0'))::uuid, choice, null)
$$;

create function public.fixture_denied(number int, choice text, expected_state text, expected_text text)
returns void language plpgsql security invoker as $$
begin
  perform public.fixture_signoff(number, choice);
  raise exception 'Fixture unexpectedly confirmed';
exception when others then
  if sqlstate <> expected_state or position(expected_text in sqlerrm) = 0 then
    raise exception 'Unexpected result in fixture %: % %', number, sqlstate, sqlerrm;
  end if;
end;
$$;

set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
select public.fixture_denied(4,'P4','23514','A signed authorization photo');
select public.fixture_denied(5,'P5','23514','photo is unavailable');
select public.fixture_denied(6,'P6','23514','A signed authorization photo');
select public.fixture_denied(16,'P16','23514','photo is unavailable');
select public.fixture_denied(2,'B1,B4','23514','approved suggestion list');
select public.fixture_denied(2,'B1,B1','23514','one complete suggested plot option');
select public.fixture_denied(2,'B1','23514','one complete suggested plot option');
select public.fixture_denied(1,'Alternate2','23514','approved suggestion list');
select public.fixture_denied(9,'P9','23514','active client record');
select public.fixture_denied(10,'P10','P0001','not awaiting authorization');
select public.fixture_denied(15,'P15','P0001','already been allocated');

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',false);
select public.fixture_denied(7,'P7','P0001','Not authorized');
do $$
begin
  perform public.confirm_current_allocation_review('30000000-0000-4000-8000-000000000007','P7',null,null,null);
  raise exception 'Confirmation must still obey the allocation row policy';
exception when insufficient_privilege then
  if position('no longer available for confirmation' in sqlerrm)=0 then raise; end if;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000004',false);
select public.fixture_denied(7,'P7','P0001','Not authorized');
reset role;
set role anon;
select set_config('request.jwt.claim.sub','',false);
select public.fixture_denied(7,'P7','P0001','Not authorized');
reset role;

do $$
begin
  if exists (select 1 from public.allocation_requests where status='Allocated')
     or exists (select 1 from public.contract_requests)
     or exists (select 1 from public.audit_events)
     or exists (select 1 from public.plots where lead_id is not null) then
    raise exception 'A refusal left business side effects';
  end if;
end $$;

set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
select (public.fixture_signoff(1,'p1')->>'ok')::boolean;
select (public.fixture_signoff(2,'B3,B4')->>'ok')::boolean;
select (public.fixture_signoff(3,'C1,C2')->>'ok')::boolean;
select public.fixture_denied(1,'P1','P0001','not awaiting authorization');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',false);
do $$
declare
  request_id constant uuid := '30000000-0000-4000-8000-000000000007';
  original_photo constant text := 'fixture-owner/' || request_id || '.jpg';
  replacement_photo constant text := 'fixture-owner/' || request_id || '-40000000-0000-4000-8000-000000000001.jpg';
begin
  update storage.objects set name = replacement_photo
  where bucket_id = 'allocation-auth-docs' and name = original_photo;
  if found then raise exception 'The fixture must disallow overwriting authorization objects'; end if;

  insert into storage.objects values ('allocation-auth-docs', replacement_photo);
  update public.allocation_requests set auth_doc_photo_path = replacement_photo
  where id = request_id and status = 'Awaiting Authorization';
  if not found then raise exception 'The replacement must be attached while sign-off is open'; end if;
  begin
    perform public.confirm_current_allocation_review(request_id,'P7',null,null,original_photo);
    raise exception 'A reviewer must not confirm against a replaced photo';
  exception when check_violation then
    if position('allocation review changed' in sqlerrm)=0 then raise; end if;
  end;
  if (public.confirm_current_allocation_review(request_id,'P7',null,null,replacement_photo)->>'ok')::boolean
      is distinct from true then
    raise exception 'A matching photo without a legacy review identifier must still confirm';
  end if;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000005',false);
select (public.confirm_current_allocation_review(id,'P8',null,authorization_review_id,auth_doc_photo_path)->>'ok')::boolean
from public.allocation_requests where id='30000000-0000-4000-8000-000000000008';
reset role;

do $$
begin
  if (select count(*) from public.allocation_requests where status='Allocated') <> 5
     or (select count(*) from public.plots where lead_id is not null and status='Allocated') <> 7
     or (select count(*) from public.contract_requests where source='allocation') <> 5
     or (select count(*) from public.audit_events where event_type='allocation.confirmed') <> 5
     or (select count(*) from storage.objects where bucket_id = 'allocation-auth-docs'
         and name like 'fixture-owner/30000000-0000-4000-8000-000000000007%') <> 2 then
    raise exception 'Unexpected request, inventory, contract or audit totals';
  end if;
  if has_function_privilege('anon','app_allocation_private.require_signoff_evidence()','EXECUTE')
     or has_function_privilege('authenticated','app_allocation_private.require_signoff_evidence()','EXECUTE')
     or has_function_privilege('anon','public.confirm_current_allocation_review(uuid,text,text,uuid,text)','EXECUTE') then
    raise exception 'The private trigger helper grants execution to a client role';
  end if;
end $$;

-- A downstream write failure must roll back the request and plot together.
alter table public.contract_requests add constraint fixture_refusal
  check (lead_id <> '20000000-0000-4000-8000-000000000012');
set role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
select public.fixture_denied(12,'L1','23514','fixture_refusal');
reset role;
alter table public.contract_requests drop constraint fixture_refusal;
do $$
begin
  if not exists (select 1 from public.allocation_requests where id='30000000-0000-4000-8000-000000000012' and status='Awaiting Authorization')
     or exists (select 1 from public.plots where plot_number='L1')
     or (select count(*) from public.audit_events) <> 5 then
    raise exception 'Downstream failure did not roll back cleanly';
  end if;
end $$;

-- A confirmed request keeps its signed attachment and must enter the server
-- correction workflow to change its assignment. Routine flags still work.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
do $$
declare
  request_id constant uuid := '30000000-0000-4000-8000-000000000007';
begin
  begin
    update public.allocation_requests set auth_doc_uploaded_by='different-uploader' where id=request_id;
    raise exception 'Confirmed provenance must be locked';
  exception when check_violation then
    if sqlerrm <> 'Signed evidence is locked after allocation confirmation.' then raise; end if;
  end;
  begin
    update public.allocation_requests set status='Pending', plot_number=null where id=request_id;
    raise exception 'Confirmed assignment changes must use the correction workflow';
  exception when insufficient_privilege then
    if sqlerrm <> 'Use the allocation correction workflow to change a confirmed allocation.' then raise; end if;
  end;
  update public.allocation_requests set flag_reason='Fixture flag' where id=request_id;
  if not found then raise exception 'Routine flags must stay available'; end if;
end $$;

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
do $$
declare
  request_id constant uuid := '30000000-0000-4000-8000-000000000007';
  new_path constant text := 'fixture-manager/' || request_id || '-40000000-0000-4000-8000-000000000002.jpg';
  original_path text;
begin
  select auth_doc_photo_path into strict original_path from public.allocation_requests where id=request_id;
  begin
    update public.allocation_requests set auth_doc_photo_path=null where id=request_id;
    raise exception 'Management edits must preserve confirmed evidence';
  exception when check_violation then
    if sqlerrm <> 'Signed evidence is locked after allocation confirmation.' then raise; end if;
  end;
  if (public.edit_allocated_plot(request_id, 'P14')->>'ok')::boolean is distinct from true then
    raise exception 'The authorized plot correction must succeed';
  end if;
  if not exists (select 1 from public.allocation_requests where id=request_id
                 and plot_number='P14' and auth_doc_photo_path=original_path) then
    raise exception 'The authorized plot correction must preserve the signed attachment';
  end if;
  if (public.revert_allocation(request_id)->>'ok')::boolean is distinct from true then
    raise exception 'The authorized reversal must succeed';
  end if;
  if not exists (select 1 from public.allocation_requests where id=request_id
                 and status='Pending' and auth_doc_photo_path is null
                 and auth_doc_uploaded_by is null and auth_doc_uploaded_at is null
                 and auth_doc_ai_status is null and auth_doc_ai_note is null) then
    raise exception 'The reopened request must start without active signed evidence';
  end if;

  update public.allocation_requests set status='Awaiting Authorization' where id=request_id;
  perform public.fixture_denied(7,'P7','23514','A signed authorization photo');
  update public.allocation_requests set auth_doc_photo_path=original_path where id=request_id;
  perform public.fixture_denied(7,'P7','23514','Attach a new signed authorization photo');

  insert into storage.objects values ('allocation-auth-docs', new_path);
  update public.allocation_requests set auth_doc_photo_path=new_path where id=request_id;
  if (public.fixture_signoff(7,'P7')->>'ok')::boolean is distinct from true then
    raise exception 'Fresh signed evidence must support a second confirmation';
  end if;
end $$;

-- The live Send Back action updates the request under the caller's row policy.
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
do $$
begin
  update public.allocation_requests set status='Pending', suggested_plots=null
  where id='30000000-0000-4000-8000-000000000013';
  if found then raise exception 'Sending back a request must still obey the row policy'; end if;
end $$;

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
do $$
declare
  request_id constant uuid := '30000000-0000-4000-8000-000000000013';
  no_photo_id constant uuid := '30000000-0000-4000-8000-000000000004';
  new_path constant text := 'fixture-manager/' || request_id || '-40000000-0000-4000-8000-000000000003.jpg';
  original_path text;
begin
  select auth_doc_photo_path into strict original_path from public.allocation_requests where id=request_id;
  update public.allocation_requests
  set auth_doc_uploaded_by='fixture-owner', auth_doc_uploaded_at=now(),
      auth_doc_ai_status='verified', auth_doc_ai_note='Synthetic review'
  where id=request_id;
  update public.allocation_requests
  set status='Pending', suggested_plots=null, flag_reason='Update plot options',
      flagged_by='fixture-manager', flagged_at=now()
  where id=request_id;
  if not exists (select 1 from public.allocation_requests where id=request_id
                 and status='Pending' and suggested_plots is null and flag_reason='Update plot options'
                 and flagged_by='fixture-manager' and flagged_at is not null
                 and auth_doc_photo_path is null and auth_doc_uploaded_by is null
                 and auth_doc_uploaded_at is null and auth_doc_ai_status is null and auth_doc_ai_note is null) then
    raise exception 'Send Back must preserve the requested changes and reset the active evidence';
  end if;
  update public.allocation_requests set status='Pending', suggested_plots=null where id=no_photo_id;
  if not found then raise exception 'Send Back must also work before a photo has been attached'; end if;

  update public.allocation_requests set status='Awaiting Authorization', suggested_plots='P13' where id=request_id;
  perform public.fixture_denied(13,'P13','23514','A signed authorization photo');
  update public.allocation_requests set auth_doc_photo_path=original_path where id=request_id;
  perform public.fixture_denied(13,'P13','23514','Attach a new signed authorization photo');

  insert into storage.objects values ('allocation-auth-docs', new_path);
  update public.allocation_requests set auth_doc_photo_path=new_path where id=request_id;
  if (public.fixture_signoff(13,'P13')->>'ok')::boolean is distinct from true then
    raise exception 'A request sent back for changes must accept fresh signed evidence';
  end if;
end $$;
do $$
declare
  request_id constant uuid := '30000000-0000-4000-8000-000000000012';
  new_path constant text := 'fixture-manager/' || request_id || '-40000000-0000-4000-8000-000000000004.jpg';
  original_path text;
  first_review uuid;
  current_review uuid;
begin
  select auth_doc_photo_path into strict original_path from public.allocation_requests where id=request_id;
  update public.allocation_requests set suggested_plots='L1' where id=request_id;
  if not exists (select 1 from public.allocation_requests where id=request_id
                 and auth_doc_photo_path=original_path and authorization_review_id is null) then
    raise exception 'Saving identical options must keep the current evidence';
  end if;
  update public.allocation_requests set suggested_plots='L1,Alternate12' where id=request_id
  returning authorization_review_id into strict first_review;
  if first_review is null or not exists (select 1 from public.allocation_requests where id=request_id
      and status='Awaiting Authorization' and auth_doc_photo_path is null) then
    raise exception 'Changing saved plot options must start a new review without active evidence';
  end if;
  update public.allocation_requests set suggested_plots='L1' where id=request_id
  returning authorization_review_id into strict current_review;
  if current_review is null or current_review=first_review then
    raise exception 'Returning to earlier options must still start a new review';
  end if;
  update public.allocation_requests set authorization_review_id=first_review where id=request_id;
  if not exists (select 1 from public.allocation_requests where id=request_id and authorization_review_id=current_review) then
    raise exception 'A client cannot choose the current review identifier';
  end if;
  update public.allocation_requests set auth_doc_photo_path=new_path
  where id=request_id and status='Awaiting Authorization' and authorization_review_id=first_review;
  if found then raise exception 'An upload from an earlier review must attach to zero rows'; end if;

  perform public.fixture_denied(12,'L1','23514','A signed authorization photo');
  update public.allocation_requests set auth_doc_photo_path=original_path where id=request_id;
  perform public.fixture_denied(12,'L1','23514','Attach a new signed authorization photo');
  insert into storage.objects values ('allocation-auth-docs', new_path);
  update public.allocation_requests set auth_doc_photo_path=new_path
  where id=request_id and status='Awaiting Authorization' and authorization_review_id=current_review;
  if not found then raise exception 'The current review must accept an attachment'; end if;
  begin
    perform public.confirm_current_allocation_review(request_id,'L1',null,first_review,new_path);
    raise exception 'A reviewer must not confirm from an earlier review even with the current photo';
  exception when check_violation then
    if position('allocation review changed' in sqlerrm)=0 then raise; end if;
  end;
  if (public.confirm_current_allocation_review(request_id,'L1',null,current_review,new_path)->>'ok')::boolean
      is distinct from true then
    raise exception 'The revised allocation must confirm with current evidence';
  end if;
end $$;
reset role;
do $$
begin
  if not exists (
    select 1 from app_allocation_private.retired_authorizations a
    join storage.objects o on o.bucket_id='allocation-auth-docs' and o.name=a.photo_path
    where a.allocation_id='30000000-0000-4000-8000-000000000007' and a.plot_number='P14'
      and a.retired_by='10000000-0000-4000-8000-000000000001' and a.retirement_reason='allocation_reversed'
  ) or not exists (
    select 1 from app_allocation_private.retired_authorizations a
    join storage.objects o on o.bucket_id='allocation-auth-docs' and o.name=a.photo_path
    where a.allocation_id='30000000-0000-4000-8000-000000000013' and a.suggested_plots='P13,Alternate13'
      and a.uploaded_by='fixture-owner' and a.uploaded_at is not null
      and a.retired_by='10000000-0000-4000-8000-000000000001' and a.retirement_reason='returned_for_changes'
  ) or not exists (
    select 1 from app_allocation_private.retired_authorizations a
    join storage.objects o on o.bucket_id='allocation-auth-docs' and o.name=a.photo_path
    where a.allocation_id='30000000-0000-4000-8000-000000000012' and a.suggested_plots='L1'
      and a.retirement_reason='returned_for_changes'
  ) or has_table_privilege('authenticated','app_allocation_private.retired_authorizations','SELECT')
    or has_table_privilege('anon','app_allocation_private.retired_authorizations','SELECT') then
    raise exception 'The original photo must remain linked to a private historical record';
  end if;
end $$;
drop trigger allocation_retain_reversed_evidence on public.allocation_requests;
create trigger allocation_retain_reversed_evidence
before update of status on public.allocation_requests
for each row when ((old.status in ('Allocated', 'Awaiting Authorization') and new.status = 'Pending')
                or (old.status = 'Awaiting Authorization' and new.status = 'Allocated'))
execute function app_allocation_private.retain_reversed_allocation_evidence();
do $$
begin
  if (select count(*) from app_allocation_private.retired_authorizations) <> 3 then
    raise exception 'Code rollback must retain all archived photo references';
  end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
do $$
begin
  if (public.revert_allocation('30000000-0000-4000-8000-000000000007')->>'ok')::boolean is distinct from true then
    raise exception 'Review rollback must preserve the earlier reversal workflow';
  end if;
end $$;
reset role;
do $$
begin
  if (select count(*) from app_allocation_private.retired_authorizations) <> 4 then
    raise exception 'Reversal after a review rollback must still archive the photo';
  end if;
end $$;
rollback;

-- Code rollback leaves the existing triggers, all records and their counts intact.
drop function public.confirm_current_allocation_review(uuid,text,text,uuid,text);
drop trigger allocation_retain_reversed_evidence on public.allocation_requests;
drop function app_allocation_private.retain_reversed_allocation_evidence();
drop trigger allocation_preserve_confirmed_evidence on public.allocation_requests;
drop function app_allocation_private.preserve_confirmed_allocation_evidence();
do $$
begin
  if not exists (select 1 from pg_trigger where tgrelid='public.allocation_requests'::regclass
                 and tgname='allocation_require_signoff_evidence' and tgenabled='O') then
    raise exception 'Evidence-lock rollback must preserve the confirmation guard';
  end if;
end $$;
drop trigger allocation_require_signoff_evidence on public.allocation_requests;
drop function app_allocation_private.require_signoff_evidence();
do $$
begin
  if to_regprocedure('app_allocation_private.require_signoff_evidence()') is not null
     or not exists (
       select 1 from pg_trigger where tgrelid='public.allocation_requests'::regclass
       and tgname='allocation_guard_new_active_request' and tgenabled='O'
     )
     or (select count(*) from public.allocation_requests where status='Allocated') <> 5
     or (select count(*) from public.plots where lead_id is not null) <> 7
     or (select count(*) from public.contract_requests) <> 5
     or (select count(*) from public.audit_events) <> 5 then
    raise exception 'Scoped rollback touched an original object or business result';
  end if;
end $$;
