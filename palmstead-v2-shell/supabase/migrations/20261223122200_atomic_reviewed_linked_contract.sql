-- The reviewed linked generator writes its Vault generation and its
-- corresponding issuance log in one transaction. Existing payment,
-- allocation, saved-workspace and catalog validation triggers still run.
-- Standalone generation and the explicit correction policy are unchanged.
create function public.issue_reviewed_linked_contract(
  p_lead_id uuid, p_agent_key text, p_client_name text,
  p_contract_request_id uuid, p_template_id uuid, p_template_version_id uuid,
  p_version_number integer, p_content_snapshot jsonb, p_field_values jsonb,
  p_pdf_path text
) returns jsonb
language plpgsql volatile security invoker set search_path = ''
as $$
declare
  v_actor text := public.my_key();
  v_staff_name text;
  v_lead public.leads%rowtype;
  v_generation uuid;
  v_contract public.contracts%rowtype;
begin
  if auth.uid() is null or v_actor is null
    or not coalesce(public.has_permission('contracts.generate'),false) then
    raise exception 'Your account cannot issue contracts.' using errcode='42501';
  end if;
  select name into v_staff_name from public.profiles where id=auth.uid() and active is true;
  if v_staff_name is null then
    raise exception 'Your account cannot issue contracts.' using errcode='42501';
  end if;
  if p_lead_id is null or nullif(btrim(p_client_name),'') is null
    or p_pdf_path is null or split_part(p_pdf_path,'/',1)<>p_lead_id::text
    or lower(right(p_pdf_path,4))<>'.pdf'
    or jsonb_typeof(p_field_values) is distinct from 'object'
    or jsonb_typeof(p_content_snapshot) is distinct from 'array'
    or jsonb_exists(p_field_values,'pipelineAtomicIssuance') then
    raise exception 'Review the selected client and contract before issuing.' using errcode='22023';
  end if;

  -- Do not write to a client whose owner changed while the PDF was prepared.
  -- Finance's existing ledger and commercial-terms triggers also lock and
  -- verify this same lead before the generation is inserted.
  select * into v_lead from public.leads where id=p_lead_id and deleted_at is null for share;
  if not found or v_lead.agent_key is distinct from p_agent_key then
    raise exception 'The linked client changed or is unavailable. Reopen and review the contract.' using errcode='40001';
  end if;
  if p_contract_request_id is not null and not exists(
    select 1 from public.contract_requests where id=p_contract_request_id and lead_id=p_lead_id
  ) then
    raise exception 'The linked contract request is unavailable. Review the contract.' using errcode='40001';
  end if;

  -- Keep all existing generation evidence intact, including the immutable
  -- reviewed payment fingerprint and saved-workspace issuance identity.
  insert into public.contract_generations(
    contract_request_id,lead_id,client_name,template_id,template_version_id,version_number_snapshot,
    content_snapshot,field_values_snapshot,pdf_storage_path,generated_by,generated_by_name
  ) values (
    p_contract_request_id,p_lead_id,p_client_name,p_template_id,p_template_version_id,p_version_number,
    p_content_snapshot,p_field_values,p_pdf_path,v_actor,v_staff_name
  ) returning id into v_generation;

  insert into public.contracts(lead_id,client_name,agent_key,created_by,created_by_name,issued_generation_id)
  values(p_lead_id,p_client_name,v_lead.agent_key,v_actor,v_staff_name,v_generation)
  returning * into v_contract;
  return to_jsonb(v_contract);
end;
$$;
revoke all on function public.issue_reviewed_linked_contract(uuid,text,text,uuid,uuid,uuid,integer,jsonb,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function public.issue_reviewed_linked_contract(uuid,text,text,uuid,uuid,uuid,integer,jsonb,jsonb,text) to authenticated;
