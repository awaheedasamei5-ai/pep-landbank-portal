-- Separate the pre-visit estimate decision from the post-visit actual decision.
-- Existing Finalized rows remain untouched and are treated as legacy records.
alter table public.weekly_visit_forms
  add column if not exists estimate_approved_at timestamptz,
  add column if not exists estimate_approved_by text,
  add column if not exists estimate_approved_by_name text,
  add column if not exists actual_submitted_at timestamptz,
  add column if not exists actual_submitted_by text,
  add column if not exists actual_submitted_by_name text,
  add column if not exists zero_cost_reason text;

create or replace function public.guard_weekly_visit_form_approval()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
  v_role text;
  v_key text;
  v_name text;
  v_signature text;
  v_actual numeric;
begin
  -- Migrations and trusted maintenance can still repair legacy records.
  if auth.uid() is null and current_user in ('postgres', 'service_role') then
    return new;
  end if;
  select role, agent_key, name, signature_data
    into v_role, v_key, v_name, v_signature
  from public.profiles where id = auth.uid() and active is true;
  if v_key is null then raise exception 'An active staff account is required' using errcode = '42501'; end if;

  if tg_op = 'INSERT' then
    if new.visit_date is null or new.status <> 'Open'
      or new.estimate_approved_at is not null or new.actual_submitted_at is not null
      or new.estimate_approved_by is not null or new.estimate_approved_by_name is not null
      or new.actual_submitted_by is not null or new.actual_submitted_by_name is not null
      or new.approved_by is not null or new.approved_by_name is not null
      or new.approved_signature is not null or new.finalized_at is not null then
      raise exception 'Create a dated open authorization without decisions' using errcode = '23514';
    end if;
  else
    if new.id is distinct from old.id or new.week_start is distinct from old.week_start
      or new.visit_date is distinct from old.visit_date then
      raise exception 'Authorization identity and date cannot be changed' using errcode = '42501';
    end if;
    if old.status = 'Finalized' then
      raise exception 'Approved actual costs are locked' using errcode = '42501';
    end if;
    if old.estimate_approved_at is not null and (
      new.vehicle_rental_est is distinct from old.vehicle_rental_est
      or new.drivers_tip_est is distinct from old.drivers_tip_est
      or new.fuel_est is distinct from old.fuel_est
      or new.refreshment_est is distinct from old.refreshment_est
      or new.tnt_est is distinct from old.tnt_est
      or new.site_manager_name is distinct from old.site_manager_name) then
      raise exception 'Approved estimates are locked' using errcode = '42501';
    end if;
    if old.actual_submitted_at is not null and (
      new.vehicle_rental_act is distinct from old.vehicle_rental_act
      or new.drivers_tip_act is distinct from old.drivers_tip_act
      or new.fuel_act is distinct from old.fuel_act
      or new.refreshment_act is distinct from old.refreshment_act
      or new.zero_cost_reason is distinct from old.zero_cost_reason) then
      raise exception 'Submitted actual costs are locked' using errcode = '42501';
    end if;

    if new.estimate_approved_at is distinct from old.estimate_approved_at then
      if old.estimate_approved_at is not null or new.estimate_approved_at is null or v_role <> 'manager' then
        raise exception 'Only Management may approve an estimate once' using errcode = '42501';
      end if;
      if not exists (select 1 from public.site_visits v
        where v.visit_date = new.visit_date and v.deleted_at is null) then
        raise exception 'Book at least one visit before approving its estimate' using errcode = '23514';
      end if;
      new.estimate_approved_at := clock_timestamp();
      new.estimate_approved_by := v_key;
      new.estimate_approved_by_name := v_name;
    elsif new.estimate_approved_by is distinct from old.estimate_approved_by
      or new.estimate_approved_by_name is distinct from old.estimate_approved_by_name then
      raise exception 'Estimate approver is set by the server' using errcode = '42501';
    end if;

    v_actual := coalesce(new.vehicle_rental_act, 0) + coalesce(new.drivers_tip_act, 0)
      + coalesce(new.fuel_act, 0) + coalesce(new.refreshment_act, 0) + coalesce(new.tnt_act, 0);
    if new.actual_submitted_at is distinct from old.actual_submitted_at then
      if old.actual_submitted_at is not null or new.actual_submitted_at is null
        or new.estimate_approved_at is null or new.visit_date > current_date then
        raise exception 'Approve the estimate and complete the visit before submitting actuals' using errcode = '23514';
      end if;
      if not exists (select 1 from public.site_visits v
        where v.visit_date = new.visit_date and v.deleted_at is null)
        or exists (select 1 from public.site_visits v
          where v.visit_date = new.visit_date and v.deleted_at is null and v.attended is null) then
        raise exception 'Resolve attendance for every booking before submitting actuals' using errcode = '23514';
      end if;
      if v_actual = 0 and length(trim(coalesce(new.zero_cost_reason, ''))) < 10 then
        raise exception 'Explain a zero-cost visit before submitting actuals' using errcode = '23514';
      end if;
      new.actual_submitted_at := clock_timestamp();
      new.actual_submitted_by := v_key;
      new.actual_submitted_by_name := v_name;
    elsif new.actual_submitted_by is distinct from old.actual_submitted_by
      or new.actual_submitted_by_name is distinct from old.actual_submitted_by_name then
      raise exception 'Actual submitter is set by the server' using errcode = '42501';
    end if;

    if new.status is distinct from old.status then
      if old.status <> 'Open' or new.status <> 'Finalized' or v_role <> 'manager'
        or new.estimate_approved_at is null or new.actual_submitted_at is null then
        raise exception 'Only Management may approve submitted actuals' using errcode = '42501';
      end if;
      new.approved_by := v_key;
      new.approved_by_name := v_name;
      new.approved_signature := v_signature;
      new.finalized_at := clock_timestamp();
    elsif new.approved_by is distinct from old.approved_by
      or new.approved_by_name is distinct from old.approved_by_name
      or new.approved_signature is distinct from old.approved_signature
      or new.finalized_at is distinct from old.finalized_at then
      raise exception 'Actual approval is set by the server' using errcode = '42501';
    end if;
  end if;

  if coalesce(new.vehicle_rental_est, 0) < 0 or coalesce(new.drivers_tip_est, 0) < 0
    or coalesce(new.fuel_est, 0) < 0 or coalesce(new.refreshment_est, 0) < 0
    or coalesce(new.tnt_est, 0) < 0 or coalesce(new.vehicle_rental_act, 0) < 0
    or coalesce(new.drivers_tip_act, 0) < 0 or coalesce(new.fuel_act, 0) < 0
    or coalesce(new.refreshment_act, 0) < 0 or coalesce(new.tnt_act, 0) < 0 then
    raise exception 'Site visit costs cannot be negative' using errcode = '23514';
  end if;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists guard_weekly_visit_form_approval on public.weekly_visit_forms;
create trigger guard_weekly_visit_form_approval
before insert or update on public.weekly_visit_forms
for each row execute function public.guard_weekly_visit_form_approval();

drop policy if exists wvf_staff_upd on public.weekly_visit_forms;
create policy wvf_staff_upd on public.weekly_visit_forms for update to authenticated
  using (coalesce(public.my_key(), '') <> '')
  with check (coalesce(public.my_key(), '') <> '');
drop policy if exists wvf_staff_ins on public.weekly_visit_forms;
create policy wvf_staff_ins on public.weekly_visit_forms for insert to authenticated
  with check (coalesce(public.my_key(), '') <> '');
revoke insert, update, delete on public.weekly_visit_forms from anon;

-- Approval verifies the incurred amount; it is not evidence that a vault paid it.
-- Preserve the Finance link, but leave the resulting expense pending for a
-- separate payment-method and receipt review instead of auto-posting cash.
create or replace function public.sync_sva_actual_costs_to_expenses()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_total numeric;
begin
  if new.status = 'Finalized' and old.status is distinct from new.status then
    v_total := coalesce(new.vehicle_rental_act,0) + coalesce(new.drivers_tip_act,0)
      + coalesce(new.fuel_act,0) + coalesce(new.refreshment_act,0) + coalesce(new.tnt_act,0);
    if v_total <= 0 or exists (select 1 from public.expenses where sva_form_id = new.id) then
      return new;
    end if;
    insert into public.expenses (
      category, amount, payment_method, expense_date, description,
      logged_by, logged_by_name, status, decision_note, sva_form_id
    ) values (
      'Fuel & Transport', v_total, 'cash', coalesce(new.visit_date, new.week_start),
      'Site visit actual cost approved; payment method and receipt must be verified before posting. Week of ' || new.week_start::text,
      new.approved_by, new.approved_by_name, 'pending',
      'Generated from Site Visit Authorization. Cash is a provisional method, not confirmation of payment.', new.id
    );
  end if;
  return new;
end;
$$;
