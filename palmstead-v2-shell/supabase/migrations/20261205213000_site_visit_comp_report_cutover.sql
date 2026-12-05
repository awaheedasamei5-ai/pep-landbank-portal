-- Apply only after the canonical Palmstead frontend serves the new report-
-- backed request form. Existing requests remain reviewable. Old browser tabs
-- cannot reserve any new credits without the two exact archived reports.
revoke all on function public.site_visit_request_comp_leave(date,text) from public,anon,authenticated;
