-- The existing three statuses are active. Only the audited payment
-- correction action below makes a cancellation eligible for automatic restart.
alter table public.allocation_requests drop constraint allocation_requests_status_check;
alter table public.allocation_requests add constraint allocation_requests_status_check
  check (status in ('Pending', 'Awaiting Authorization', 'Allocated', 'Cancelled'));

create schema if not exists app_allocation_private;
create table app_allocation_private.payment_allocation_corrections (
  voided_payment_id uuid primary key references public.payments(id) on delete cascade,
  cancelled_request_id uuid not null unique references public.allocation_requests(id) on delete cascade,
  replacement_payment_id uuid unique references public.payments(id),
  cancelled_by uuid not null,
  cancelled_at timestamptz not null default now()
);
revoke all on app_allocation_private.payment_allocation_corrections from public, anon, authenticated;

-- Serialize new active requests with approval and manual creation on the
-- lead row. Historical duplicates remain available for separate reconciliation.
create function app_allocation_private.guard_new_active_request()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.status = 'Cancelled'
     and (new.status is distinct from old.status or new.lead_id is distinct from old.lead_id) then
    raise exception 'Cancelled allocation requests must remain in history.' using errcode = '23514';
  end if;
  if new.lead_id is null or new.status not in ('Pending', 'Awaiting Authorization', 'Allocated') then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.lead_id is not distinct from old.lead_id
     and old.status in ('Pending', 'Awaiting Authorization', 'Allocated') then
    return new;
  end if;

  perform 1 from public.leads where id = new.lead_id for update;
  if exists (
    select 1 from public.allocation_requests
    where lead_id = new.lead_id and id is distinct from new.id
      and status in ('Pending', 'Awaiting Authorization', 'Allocated')
  ) then
    raise exception 'This client already has an active allocation request.' using errcode = '23505';
  end if;
  return new;
end;
$$;
revoke all on function app_allocation_private.guard_new_active_request() from public, anon, authenticated;
create trigger allocation_guard_new_active_request
  before insert or update of lead_id, status on public.allocation_requests
  for each row execute function app_allocation_private.guard_new_active_request();

create function public.finance_void_payment_for_allocation_correction(p_payment_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  payment public.payments%rowtype;
  client public.leads%rowtype;
  request public.allocation_requests%rowtype;
  remaining_paid numeric;
  threshold numeric;
begin
  if auth.uid() is null or public.my_role() is distinct from 'manager' then
    raise exception 'Management access required.' using errcode = '42501';
  end if;
  select * into payment from public.payments where id = p_payment_id and status = 'approved' for update;
  if not found then raise exception 'An approved payment is required.' using errcode = '22023'; end if;
  select * into client from public.leads where id = payment.lead_id and deleted_at is null for update;
  if not found or coalesce(client.grand_total, 0) <= 0 then
    raise exception 'A client with a contract total is required.' using errcode = '22023';
  end if;
  select coalesce(sum(amount), 0) into remaining_paid from public.payments
  where lead_id = client.id and status = 'approved' and id <> p_payment_id;
  select coalesce((select allocation_threshold_pct from public.app_config limit 1), 30) into threshold;
  if coalesce(client.amt_paid, 0) * 100 < client.grand_total * threshold
     or remaining_paid * 100 >= client.grand_total * threshold then
    raise exception 'Use the standard void action when eligibility is unchanged.' using errcode = '22023';
  end if;

  select * into request from public.allocation_requests
  where lead_id = client.id and status = 'Pending' and nullif(btrim(plot_number), '') is null
  order by id limit 1 for update;
  if not found or exists (
    select 1 from public.allocation_requests where lead_id = client.id and id <> request.id
      and status in ('Pending', 'Awaiting Authorization', 'Allocated')
  ) then
    raise exception 'Exactly one unassigned pending allocation is required. Review the allocation first.'
      using errcode = '22023';
  end if;

  update public.allocation_requests
    set status = 'Cancelled', resolved_at = now(),
        history = coalesce(history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
          'type', 'cancelled', 'reasonCode', 'payment_correction', 'reason', btrim(p_reason),
          'paymentId', p_payment_id, 'at', now(), 'by', public.my_key()))
    where id = request.id;
  perform public.finance_void_client_payment(p_payment_id, p_reason);
  insert into app_allocation_private.payment_allocation_corrections
    (voided_payment_id, cancelled_request_id, cancelled_by)
  values (p_payment_id, request.id, auth.uid());
end;
$$;

create function public.finance_allocation_correction_options(p_lead_ids uuid[])
returns table(payment_id uuid, lead_id uuid, payment_date date, amount numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.my_role() is distinct from 'manager' then
    raise exception 'Management access required.' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_lead_ids), 0) > 100 then
    raise exception 'Too many clients for one correction lookup.' using errcode = '22023';
  end if;
  return query select p.id, p.lead_id, p.payment_date, p.amount
    from app_allocation_private.payment_allocation_corrections c
    join public.payments p on p.id = c.voided_payment_id
    join public.allocation_requests r on r.id = c.cancelled_request_id and r.status = 'Cancelled'
    where c.replacement_payment_id is null and p.status = 'voided' and p.lead_id = any(p_lead_ids)
    order by p.payment_date desc, p.id;
end;
$$;

create function public.finance_approve_corrected_client_payment(p_payment_id uuid, p_voided_payment_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  payment public.payments%rowtype;
begin
  if auth.uid() is null or public.my_role() is distinct from 'manager' then
    raise exception 'Management access required.' using errcode = '42501';
  end if;
  select * into payment from public.payments where id = p_payment_id and status = 'pending' for update;
  if not found then raise exception 'A pending replacement payment is required.' using errcode = '22023'; end if;

  update app_allocation_private.payment_allocation_corrections c set replacement_payment_id = p_payment_id
  from public.payments original, public.allocation_requests cancelled
  where c.voided_payment_id = p_voided_payment_id and c.replacement_payment_id is null
    and original.id = c.voided_payment_id and original.status = 'voided' and original.lead_id = payment.lead_id
    and cancelled.id = c.cancelled_request_id and cancelled.status = 'Cancelled'
    and cancelled.lead_id = payment.lead_id;
  if not found then
    raise exception 'The original payment has no available allocation correction for this client.'
      using errcode = '22023';
  end if;
  return public.approve_payment(p_payment_id);
end;
$$;

revoke all on function public.finance_void_payment_for_allocation_correction(uuid,text),
  public.finance_allocation_correction_options(uuid[]),
  public.finance_approve_corrected_client_payment(uuid,uuid) from public, anon, authenticated;
grant execute on function public.finance_void_payment_for_allocation_correction(uuid,text),
  public.finance_allocation_correction_options(uuid[]),
  public.finance_approve_corrected_client_payment(uuid,uuid) to authenticated;

-- Retain approval's current proof checks, payment snapshots and notification
-- behavior. Only a linked replacement that crosses the threshold can ignore
-- cancelled history. Existing active requests always block a new request.
do $migration$
declare
  definition text := pg_get_functiondef('public.approve_payment(uuid)'::regprocedure);
  previous constant text := 'select exists(select 1 from public.allocation_requests where lead_id = v_lead.id) into v_allocation_exists;';
  corrected constant text := $clause$select exists(
      select 1 from public.allocation_requests r
      where r.lead_id = v_lead.id and (
        r.status <> 'Cancelled' or not (
          coalesce(v_lead.amt_paid, 0) * 100 < v_lead.grand_total * v_threshold
          and exists (
            select 1 from app_allocation_private.payment_allocation_corrections c
            join public.allocation_requests original on original.id = c.cancelled_request_id
            where c.replacement_payment_id = p_payment_id and original.lead_id = v_lead.id
              and original.status = 'Cancelled'
          )
        )
      )
    ) into v_allocation_exists;$clause$;
begin
  if length(definition) - length(replace(definition, previous, '')) <> length(previous) then
    raise exception 'Unexpected allocation guard in payment approval. Review the installed routine.';
  end if;
  execute replace(definition, previous, corrected);
end;
$migration$;
