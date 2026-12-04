-- Keep one dated authorization and cost record per visit day.
-- Historical undated weekly forms remain available as evidence.
ALTER TABLE public.weekly_visit_forms
  ADD CONSTRAINT weekly_visit_forms_dated_week_matches_day
  CHECK (
    visit_date IS NULL
    OR week_start = visit_date - (EXTRACT(ISODOW FROM visit_date)::integer - 1)
  );

CREATE UNIQUE INDEX weekly_visit_forms_one_dated_form_per_day
  ON public.weekly_visit_forms (visit_date)
  WHERE visit_date IS NOT NULL;
