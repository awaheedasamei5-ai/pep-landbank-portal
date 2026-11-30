-- Site Visit Experience is company-wide to read. Publishing or changing an
-- internal day report is assigned separately by Management in Staff access.
insert into public.permissions (key, label, description) values
  ('site_visit_experience.view_reports', 'View site visit day reports', 'Read published Site Visit Experience reports and their original PDF files.'),
  ('site_visit_experience.manage_reports', 'Manage site visit day reports', 'Build, edit and publish the company-wide Site Visit Experience day report.')
on conflict (key) do update set label = excluded.label, description = excluded.description;

insert into public.role_permissions (role, permission_key)
values ('agent', 'site_visit_experience.view_reports')
on conflict do nothing;

-- Preserve the three staff who could already publish under the legacy rule.
insert into public.staff_permission_overrides (staff_key, permission_key, granted)
select agent_key, 'site_visit_experience.manage_reports', true
from public.profiles
where agent_key in ('elias', 'emmanuel', 'elizabeth') and active is true
on conflict (staff_key, permission_key) do nothing;

drop policy if exists sve_day_reports_staff_sel on public.sve_day_reports;
create policy sve_day_reports_staff_sel on public.sve_day_reports for select to authenticated
using (public.has_permission('site_visit_experience.view_reports'));
drop policy if exists sve_day_reports_staff_ins on public.sve_day_reports;
create policy sve_day_reports_staff_ins on public.sve_day_reports for insert to authenticated
with check (public.has_permission('site_visit_experience.manage_reports') and public.has_permission('site_visit_experience.view_reports'));
drop policy if exists sve_day_reports_staff_upd on public.sve_day_reports;
create policy sve_day_reports_staff_upd on public.sve_day_reports for update to authenticated
using (public.has_permission('site_visit_experience.manage_reports') and public.has_permission('site_visit_experience.view_reports'))
with check (public.has_permission('site_visit_experience.manage_reports') and public.has_permission('site_visit_experience.view_reports'));

drop policy if exists sve_report_links_staff_sel on public.sve_report_links;
create policy sve_report_links_staff_sel on public.sve_report_links for select to authenticated
using (public.has_permission('site_visit_experience.view_reports'));
drop policy if exists sve_report_links_staff_ins on public.sve_report_links;
create policy sve_report_links_staff_ins on public.sve_report_links for insert to authenticated
with check (public.has_permission('site_visit_experience.manage_reports') and public.has_permission('site_visit_experience.view_reports'));

drop policy if exists sve_reports_sel_staff on storage.objects;
create policy sve_reports_sel_staff on storage.objects for select to authenticated
using (bucket_id = 'sve-reports' and public.has_permission('site_visit_experience.view_reports'));
drop policy if exists sve_reports_ins on storage.objects;
create policy sve_reports_ins on storage.objects for insert to authenticated
with check (bucket_id = 'sve-reports' and public.has_permission('site_visit_experience.manage_reports') and public.has_permission('site_visit_experience.view_reports'));

-- Direct deletion of a client's original feedback must not be allowed just
-- because a person can read the shared visit app.
drop policy if exists svei_staff_del on public.site_visit_experience_invites;
create policy svei_staff_del on public.site_visit_experience_invites for delete to authenticated
using (public.has_permission('site_visit_experience.manage_reports') and public.has_permission('site_visit_experience.view_reports'));
drop policy if exists svesub_staff_del on public.site_visit_experience_submissions;
create policy svesub_staff_del on public.site_visit_experience_submissions for delete to authenticated
using (public.has_permission('site_visit_experience.manage_reports') and public.has_permission('site_visit_experience.view_reports'));
drop policy if exists svei_staff_upd on public.site_visit_experience_invites;
create policy svei_staff_upd on public.site_visit_experience_invites for update to authenticated
using (public.has_permission('site_visit_experience.manage_reports') and public.has_permission('site_visit_experience.view_reports'))
with check (public.has_permission('site_visit_experience.manage_reports') and public.has_permission('site_visit_experience.view_reports'));
drop policy if exists svesub_staff_upd on public.site_visit_experience_submissions;
create policy svesub_staff_upd on public.site_visit_experience_submissions for update to authenticated
using (public.has_permission('site_visit_experience.manage_reports') and public.has_permission('site_visit_experience.view_reports'))
with check (public.has_permission('site_visit_experience.manage_reports') and public.has_permission('site_visit_experience.view_reports'));
