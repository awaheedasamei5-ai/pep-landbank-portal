-- Metadata-only Day Reports register; the original tables, policies and
-- storage objects remain unchanged. A viewer sees published reports only.
-- Management's existing manage_reports grant also permits draft metadata.
create view public.sve_day_report_index
with (security_invoker = true, security_barrier = true) as
select
  id,
  visit_date,
  status,
  sent_at,
  report_pdf_path,
  case
    when status = 'sent' and jsonb_typeof(entries) = 'array'
      then jsonb_array_length(entries)
    else 0
  end as scheduled_client_count
from public.sve_day_reports
where status = 'sent'
   or (status = 'draft' and (select public.has_permission('site_visit_experience.manage_reports')));

-- Even where Supabase default privileges are broad, this new view is
-- read-only for authenticated users. Its underlying table RLS still applies.
revoke all on public.sve_day_report_index from public, anon, authenticated, service_role;
grant select on public.sve_day_report_index to authenticated;
