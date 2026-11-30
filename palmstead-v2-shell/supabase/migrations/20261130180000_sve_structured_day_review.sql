-- Keep the site manager's operational account separate from the client's
-- original survey and from optional AI-polished prose.
alter table public.sve_day_reports
  add column if not exists day_review jsonb not null default '{}'::jsonb;

alter table public.sve_day_reports
  drop constraint if exists sve_day_reports_day_review_object;
alter table public.sve_day_reports
  add constraint sve_day_reports_day_review_object
  check (jsonb_typeof(day_review) = 'object');

comment on column public.sve_day_reports.day_review is
  'Structured, human-authored daily operations review: transport, site readiness, incidents, complaints, resolutions and next actions. The client survey remains separate.';
