-- Request preference only: never infer an estate for an issued contract.
-- Client portal users can read certain contract_requests, so keep this
-- metadata separate and restricted to the requester and queue reviewers.
create table public.contract_request_estates (
  request_id uuid primary key references public.contract_requests(id) on delete cascade,
  lead_id uuid not null,
  requested_by_uid uuid not null,
  estate_key text not null check (estate_key in ('royal-palm', 'nova-royal'))
);
alter table public.contract_request_estates enable row level security;
revoke all on public.contract_request_estates from public, anon, authenticated;
grant select, insert on public.contract_request_estates to authenticated;

create policy contract_request_estates_read on public.contract_request_estates
for select to authenticated using (
  (select public.my_key()) is not null
  and ((select auth.uid()) = requested_by_uid
    or (select public.my_role()) = 'manager'
    or (select public.my_key()) = 'elizabeth')
  and exists (
    select 1 from public.contract_requests r
    where r.id = request_id and r.lead_id = contract_request_estates.lead_id
  )
);

create policy contract_request_estates_add on public.contract_request_estates
for insert to authenticated with check (
  (select auth.uid()) = requested_by_uid
  and (select public.my_key()) is not null
  and exists (
    select 1 from public.contract_requests r
    join public.leads l on l.id = r.lead_id and l.deleted_at is null
    where r.id = request_id and r.lead_id = contract_request_estates.lead_id
      and r.requested_by = (select public.my_key())
      and r.source = 'staff' and r.status = 'pending'
  )
);

-- Invoker mode retains existing lead RLS, even for callers outside the app.
-- One transaction: either the request and its selected estate both save or neither does.
create function public.create_staff_contract_request(
  p_lead_id uuid, p_note text default null, p_requested_estate text default null
) returns public.contract_requests
language plpgsql security invoker set search_path = ''
as $$
declare
  v_actor text := public.my_key();
  v_staff_name text;
  v_client_name text;
  v_request public.contract_requests;
begin
  if v_actor is null then
    raise exception 'An active staff account is required.' using errcode = '42501';
  end if;
  if p_requested_estate is not null and p_requested_estate not in ('royal-palm', 'nova-royal') then
    raise exception 'Choose a supported estate.' using errcode = '22023';
  end if;
  select name into v_staff_name from public.profiles where id = auth.uid() and active is true;
  select name into v_client_name from public.leads where id = p_lead_id and deleted_at is null;
  if v_staff_name is null or v_client_name is null then
    raise exception 'Choose an active client you can access.' using errcode = '42501';
  end if;

  insert into public.contract_requests(lead_id, client_name, requested_by, requested_by_name, note, source)
  values (p_lead_id, v_client_name, v_actor, v_staff_name, nullif(btrim(p_note), ''), 'staff')
  returning * into v_request;
  if p_requested_estate is not null then
    insert into public.contract_request_estates(request_id, lead_id, requested_by_uid, estate_key)
    values (v_request.id, p_lead_id, auth.uid(), p_requested_estate);
  end if;
  return v_request;
end;
$$;
revoke execute on function public.create_staff_contract_request(uuid, text, text) from public, anon;
grant execute on function public.create_staff_contract_request(uuid, text, text) to authenticated;
