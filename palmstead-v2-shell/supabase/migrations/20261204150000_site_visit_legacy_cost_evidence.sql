-- Historical weekly estimates are not actual spending. Keep source records
-- intact while Management gathers dated evidence for a later approval.
create table if not exists public.site_visit_legacy_cost_evidence (
  id uuid primary key default gen_random_uuid(),
  legacy_form_id uuid not null references public.weekly_visit_forms(id),
  visit_date date,
  proposed_amount numeric(12,2),
  evidence_reference text not null check (char_length(btrim(evidence_reference)) between 4 and 120),
  note text not null default '' check (char_length(note) <= 2000),
  proof_path text not null unique,
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  supersedes_id uuid references public.site_visit_legacy_cost_evidence(id),
  constraint evidence_amount_nonnegative check (proposed_amount is null or proposed_amount >= 0),
  constraint evidence_date_for_amount check (proposed_amount is null or visit_date is not null),
  constraint evidence_proof_path check (proof_path = legacy_form_id::text || '/' || created_by::text || '/' || id::text ||
    case when right(proof_path, 4) = '.pdf' then '.pdf' when right(proof_path, 4) = '.png' then '.png'
      when right(proof_path, 4) = '.jpg' then '.jpg' else '.invalid' end)
);

create index if not exists site_visit_legacy_cost_evidence_form_idx
  on public.site_visit_legacy_cost_evidence (legacy_form_id, created_at desc);

create or replace function public.check_site_visit_legacy_cost_evidence()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare v_form public.weekly_visit_forms%rowtype;
begin
  select * into v_form from public.weekly_visit_forms where id = new.legacy_form_id;
  if not found or v_form.visit_date is not null then
    raise exception 'Select an undated legacy weekly form';
  end if;
  if new.visit_date is not null and
    (new.visit_date < v_form.week_start or new.visit_date > v_form.week_start + 6) then
    raise exception 'The proposed visit date must be in the form week';
  end if;
  if new.visit_date is not null and not exists (
    select 1 from public.site_visits v where v.visit_date = new.visit_date and v.deleted_at is null
  ) then
    raise exception 'The proposed date must have an active visit booking';
  end if;
  if new.supersedes_id is not null and not exists (
    select 1 from public.site_visit_legacy_cost_evidence e
    where e.id = new.supersedes_id and e.legacy_form_id = new.legacy_form_id
  ) then
    raise exception 'Corrections must refer to evidence for the same legacy form';
  end if;
  return new;
end;
$$;
revoke all on function public.check_site_visit_legacy_cost_evidence() from public, anon, authenticated;
create trigger check_site_visit_legacy_cost_evidence_insert
before insert on public.site_visit_legacy_cost_evidence
for each row execute function public.check_site_visit_legacy_cost_evidence();

create or replace function public.prevent_site_visit_legacy_evidence_change()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'Historical cost evidence is append-only; add a correction instead';
end;
$$;
revoke all on function public.prevent_site_visit_legacy_evidence_change() from public, anon, authenticated;
create trigger site_visit_legacy_evidence_immutable
before update or delete on public.site_visit_legacy_cost_evidence
for each row execute function public.prevent_site_visit_legacy_evidence_change();

alter table public.site_visit_legacy_cost_evidence enable row level security;
grant select, insert on public.site_visit_legacy_cost_evidence to authenticated;
create policy legacy_cost_evidence_manager_select on public.site_visit_legacy_cost_evidence
  for select to authenticated using (public.my_role() = 'manager');
create policy legacy_cost_evidence_manager_insert on public.site_visit_legacy_cost_evidence
  for insert to authenticated with check (public.my_role() = 'manager' and created_by = auth.uid());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('site-visit-cost-evidence', 'site-visit-cost-evidence', false, 5242880,
  array['application/pdf','image/jpeg','image/png'])
on conflict (id) do update set public = false, file_size_limit = 5242880,
  allowed_mime_types = array['application/pdf','image/jpeg','image/png'];

create policy site_visit_cost_evidence_read on storage.objects for select to authenticated
using (bucket_id = 'site-visit-cost-evidence' and public.my_role() = 'manager');
create policy site_visit_cost_evidence_upload on storage.objects for insert to authenticated
with check (bucket_id = 'site-visit-cost-evidence' and public.my_role() = 'manager'
  and split_part(name, '/', 2) = auth.uid()::text);
create policy site_visit_cost_evidence_orphan_cleanup on storage.objects for delete to authenticated
using (bucket_id = 'site-visit-cost-evidence' and public.my_role() = 'manager'
  and split_part(name, '/', 2) = auth.uid()::text
  and not exists (select 1 from public.site_visit_legacy_cost_evidence e where e.proof_path = name));

