-- Claim a no-show message once per booking and visit date. A rescheduled
-- booking may have a different date; two devices cannot claim the same day.
create table if not exists public.site_visit_no_show_sms (
  visit_id uuid not null references public.site_visits(id) on delete cascade,
  visit_date date not null,
  recipient text not null,
  status text not null default 'pending' check (status in ('pending','sent','failed')),
  claimed_at timestamptz not null default now(),
  sent_at timestamptz,
  primary key (visit_id, visit_date)
);

alter table public.site_visit_no_show_sms enable row level security;
revoke all on public.site_visit_no_show_sms from anon, authenticated;
grant select on public.site_visit_no_show_sms to authenticated;
drop policy if exists site_visit_no_show_sms_read on public.site_visit_no_show_sms;
create policy site_visit_no_show_sms_read on public.site_visit_no_show_sms
  for select to authenticated using (
    exists (select 1 from public.site_visits v where v.id = visit_id
      and (v.agent_key = public.my_key() or public.has_permission('site_visits.view_all')))
  );

create or replace function public.claim_site_visit_no_show_sms(p_visit_id uuid)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_visit public.site_visits%rowtype; v_inserted integer;
begin
  select * into v_visit from public.site_visits where id = p_visit_id for update;
  if not found then raise exception 'Site visit not found.' using errcode = 'P0002'; end if;
  if public.my_key() is null or not (
    v_visit.agent_key = public.my_key() or public.has_permission('site_visits.view_all')
  ) then raise exception 'Not authorized for this visit.' using errcode = '42501'; end if;
  if v_visit.deleted_at is not null or v_visit.attended is distinct from false
    or v_visit.visit_date > (now() at time zone 'Africa/Accra')::date then
    raise exception 'A completed, uncancelled no-show decision is required.' using errcode = '22023';
  end if;
  if nullif(btrim(coalesce(v_visit.contact,'')), '') is null then return null; end if;
  insert into public.site_visit_no_show_sms (visit_id,visit_date,recipient)
  values (v_visit.id,v_visit.visit_date,btrim(v_visit.contact)) on conflict do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then return null; end if;
  return btrim(v_visit.contact);
end; $$;

create or replace function public.finish_site_visit_no_show_sms(p_visit_id uuid,p_visit_date date,p_sent boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if public.my_key() is null or not exists (
    select 1 from public.site_visits v where v.id = p_visit_id
      and (v.agent_key = public.my_key() or public.has_permission('site_visits.view_all'))
  ) then raise exception 'Not authorized for this visit.' using errcode = '42501'; end if;
  update public.site_visit_no_show_sms
  set status = case when p_sent then 'sent' else 'failed' end,
      sent_at = case when p_sent then now() else null end
  where visit_id = p_visit_id and visit_date = p_visit_date and status = 'pending';
end; $$;

revoke all on function public.claim_site_visit_no_show_sms(uuid) from public, anon;
revoke all on function public.finish_site_visit_no_show_sms(uuid,date,boolean) from public, anon;
grant execute on function public.claim_site_visit_no_show_sms(uuid) to authenticated;
grant execute on function public.finish_site_visit_no_show_sms(uuid,date,boolean) to authenticated;
