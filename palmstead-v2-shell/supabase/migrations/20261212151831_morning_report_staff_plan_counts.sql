begin;
-- This is an as-of read restricted to Management. The digest scheduler, SMS
-- workers, immutable report snapshot, and workday scoring are not changed.
create index staff_plan_receipt_report_day_idx on workday_private.staff_plan_receipt(work_day,submitted_at);
create function public.read_morning_report_plan_receipts(p_run uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog set row_security=off as $$
declare v_run record; v_plans bigint; v_tasks bigint;
begin
 if auth.uid() is null or not exists(select 1 from public.profiles p
   where p.id=auth.uid() and p.active is true and p.role='manager') then
   raise exception 'Active Management access required' using errcode='42501';
 end if;
 select r.kind,r.local_date,r.generated_at into v_run from public.sales_daily_digest_runs r where r.id=p_run;
 if not found or v_run.kind<>'morning' then return null; end if;
 -- Staff submission first went live during the afternoon on 12 December.
 if v_run.generated_at<timestamptz '2026-12-12 15:10:11.100+00' then
   return jsonb_build_object('status','not_captured');
 end if;
 select count(*),coalesce(sum(s.task_count),0) into v_plans,v_tasks
 from workday_private.staff_plan_receipt s
 where s.work_day=v_run.local_date and s.submitted_at<=v_run.generated_at;
 return jsonb_build_object('status','available','submitted_plans',v_plans,'tasks_in_submitted_plans',v_tasks);
end
$$;
revoke all on function public.read_morning_report_plan_receipts(uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_morning_report_plan_receipts(uuid) to authenticated;
commit;
