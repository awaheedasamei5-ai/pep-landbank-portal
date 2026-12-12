begin;

-- Freeze aggregate receipts when a new morning report is inserted. Existing
-- reports, delivery rows and schedules are not touched. STABLE uses the same
-- statement snapshot as the INSERT, not a later view of committed receipts.
create function workday_private.capture_digest_plan_totals()
returns trigger language plpgsql stable security definer
set search_path=pg_catalog set row_security=off as $$
declare
 v_plans bigint;
 v_tasks bigint;
begin
 select count(*),coalesce(sum(r.task_count),0) into v_plans,v_tasks
 from workday_private.staff_plan_receipt r
 where r.work_day=new.local_date and r.submitted_at<=new.generated_at;
 new.snapshot:=jsonb_set(new.snapshot, '{confirmedPlanSubmissions}', jsonb_build_object(
   'version',1, 'submitted_plans',v_plans, 'tasks_in_submitted_plans',v_tasks),true);
 return new;
end
$$;
revoke all on function workday_private.capture_digest_plan_totals() from public,anon,authenticated,service_role;
create trigger capture_morning_digest_plan_totals
before insert on public.sales_daily_digest_runs
for each row when (new.kind='morning')
execute function workday_private.capture_digest_plan_totals();

commit;
