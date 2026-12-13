-- Keep the existing confirmation RPC and its inventory, contract and audit effects.
create function app_allocation_private.require_signoff_evidence()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  photo_path text;
  plots text[];
  options text[];
  option_text text;
  matches_option boolean;
  plot_equivalent numeric;
  whole_units numeric;
  unit_count numeric;
begin
  if new.status is distinct from 'Allocated' then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'Allocated' then return new; end if;

  -- The normal RPC runs as its owner. A direct browser transition would
  -- skip the RPC's inventory, contract and audit effects.
  if current_user is distinct from (
    select pg_get_userbyid(p.proowner)
    from pg_proc p
    where p.oid = 'public.confirm_allocation(uuid,text,text)'::regprocedure
  ) then
    raise exception 'Confirm the allocation through the sign-off workflow.' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' or old.status is distinct from 'Awaiting Authorization' then
    raise exception 'The request must be awaiting authorization before confirmation.' using errcode = '23514';
  end if;

  photo_path := old.auth_doc_photo_path;
  if new.auth_doc_photo_path is distinct from photo_path
     or new.suggested_plots is distinct from old.suggested_plots
     or new.lead_id is distinct from old.lead_id then
    raise exception 'Review the saved authorization and suggestions before confirming.' using errcode = '23514';
  end if;

  -- Older attachments have no version suffix. New uploads use a separate object.
  if photo_path is null or photo_path !~ (
    '^[^/]+/' || old.id::text || '(-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})?\.[^/]+$'
  ) then
    raise exception 'A signed authorization photo for this request is required.' using errcode = '23514';
  end if;

  perform 1 from storage.objects
  where bucket_id = 'allocation-auth-docs' and name = photo_path
  for key share;
  if not found then
    raise exception 'The signed authorization photo is unavailable.' using errcode = '23514';
  end if;

  select coalesce(nullif(l.no_plots, 0), 1) into plot_equivalent
  from public.leads l where l.id = old.lead_id;
  if plot_equivalent is null then
    raise exception 'The linked lead is unavailable.' using errcode = '23514';
  end if;
  -- Match the existing whole- and half-plot unit rules in Pipeline.
  whole_units := floor(plot_equivalent + 0.000000001);
  unit_count := greatest(1, whole_units +
    case when plot_equivalent - whole_units >= 0.499999999 then 1 else 0 end);

  select array_agg(lower(btrim(value)) order by position) into plots
  from unnest(string_to_array(coalesce(new.plot_number, ''), ',')) with ordinality as part(value, position)
  where btrim(value) <> '';
  if plots is null or cardinality(plots) <> unit_count
     or cardinality(plots) <> (select count(distinct value) from unnest(plots) as item(value)) then
    raise exception 'Select one complete suggested plot option.' using errcode = '23514';
  end if;

  if strpos(coalesce(old.suggested_plots, ''), ';') > 0 then
    options := string_to_array(old.suggested_plots, ';');
  elsif unit_count = 1 then
    options := string_to_array(coalesce(old.suggested_plots, ''), ',');
  else
    options := array[old.suggested_plots];
  end if;

  foreach option_text in array options loop
    select array_agg(lower(btrim(value)) order by position) = plots into matches_option
    from unnest(string_to_array(option_text, ',')) with ordinality as part(value, position)
    where btrim(value) <> '';
    if matches_option is true then return new; end if;
  end loop;

  raise exception 'The selected plots are no longer in the approved suggestion list.' using errcode = '23514';
end;
$$;

revoke all on function app_allocation_private.require_signoff_evidence() from public, anon, authenticated;

create trigger allocation_require_signoff_evidence
before insert or update of status on public.allocation_requests
for each row execute function app_allocation_private.require_signoff_evidence();
