-- Pipeline's initial send records its generation, issuance log and request
-- together. The partial index covers only the new Pipeline send path, not
-- historical records, standalone contracts, or the reviewed correction flow.
create unique index contract_generations_pipeline_active_lead_uidx
on public.contract_generations(lead_id)
where lead_id is not null and voided_at is null
  and field_values_snapshot->>'pipelineAtomicIssuance' = 'v1';

create function public.issue_pipeline_contract_checked(
  p_lead_id uuid, p_expected_version integer, p_request_id uuid,
  p_estate text, p_pdf_path text, p_field_values jsonb
) returns jsonb
language plpgsql volatile security invoker set search_path = ''
as $$
declare
  v_lead public.leads%rowtype;
  v_request public.contract_requests%rowtype;
  v_actor text := public.my_key();
  v_staff_name text;
  v_generation uuid;
  v_contract uuid;
  v_pending_count integer;
begin
  if auth.uid() is null or v_actor is null
    or not coalesce(public.has_permission('contracts.generate'),false) then
    raise exception 'Your account cannot issue contracts.' using errcode='42501';
  end if;
  select name into v_staff_name from public.profiles
    where id=auth.uid() and active is true;
  if v_staff_name is null then
    raise exception 'Your account cannot issue contracts.' using errcode='42501';
  end if;
  if p_lead_id is null or p_expected_version is null or p_expected_version < 1
    or p_estate is null or p_estate not in ('royal-palm','nova-royal')
    or p_pdf_path is null or split_part(p_pdf_path,'/',1)<>p_lead_id::text
    or lower(right(p_pdf_path,4))<>'.pdf'
    or jsonb_typeof(p_field_values) is distinct from 'object'
    or p_field_values->>'contractSite' is distinct from p_estate
    or jsonb_exists_any(p_field_values,array['revisionOfGenerationId','issuanceWorkspaceDraftId','issuanceWorkspaceDraftUpdatedAt','pipelineAtomicIssuance']) then
    raise exception 'Review the selected client and contract before issuing.' using errcode='22023';
  end if;

  -- Serialize callers of this RPC, independently of JS/browser state. RLS
  -- still restricts all visible leads, generations, logs and requests.
  perform pg_advisory_xact_lock(hashtextextended('pipeline-contract:'||p_lead_id::text,0));
  select * into v_lead from public.leads where id=p_lead_id and deleted_at is null for share;
  if not found or v_lead.version is distinct from p_expected_version then
    raise exception 'The saved client changed or is unavailable. Refresh Pipeline before issuing.' using errcode='40001';
  end if;
  if exists(select 1 from public.contract_generations where lead_id=p_lead_id and voided_at is null)
    or exists(select 1 from public.contracts where lead_id=p_lead_id and voided_at is null) then
    raise exception 'An active contract is linked to this Pipeline record. Check the Contract Vault.' using errcode='23505';
  end if;

  select count(*) into v_pending_count from public.contract_requests
    where lead_id=p_lead_id and status='pending';
  select * into v_request from public.contract_requests
    where lead_id=p_lead_id
    order by (status='pending') desc, created_at desc, id
    limit 1 for update;
  if v_pending_count>1 or v_request.id is distinct from p_request_id
    or (v_request.id is not null and (
      v_request.status not in ('pending','fulfilled') or v_request.contract_generation_id is not null
      or v_request.generated_at is not null or exists(
        select 1 from public.contract_request_estates e where e.request_id=v_request.id and e.estate_key<>p_estate
      ))) then
    raise exception 'The contract request changed. Review it before issuing.' using errcode='40001';
  end if;

  insert into public.contract_generations(contract_request_id,lead_id,client_name,content_snapshot,
    field_values_snapshot,pdf_storage_path,generated_by,generated_by_name)
  values(p_request_id,p_lead_id,v_lead.name,'[]'::jsonb,
    p_field_values||jsonb_build_object('pipelineAtomicIssuance','v1'),p_pdf_path,v_actor,v_staff_name)
  returning id into v_generation;

  insert into public.contracts(lead_id,client_name,agent_key,created_by,created_by_name,issued_generation_id)
  values(p_lead_id,v_lead.name,v_lead.agent_key,v_actor,v_staff_name,v_generation)
  returning id into v_contract;

  if p_request_id is not null then
    update public.contract_requests set status='fulfilled',fulfilled_at=now(),
      contract_generation_id=v_generation,generated_at=now()
      where id=p_request_id;
    if not found then
      raise exception 'The contract request could not be completed.' using errcode='40001';
    end if;
  end if;
  return jsonb_build_object('generation_id',v_generation,'contract_id',v_contract);
end;
$$;
revoke all on function public.issue_pipeline_contract_checked(uuid,integer,uuid,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.issue_pipeline_contract_checked(uuid,integer,uuid,text,text,jsonb) to authenticated;
