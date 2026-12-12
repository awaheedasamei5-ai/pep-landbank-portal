-- Store and manage the workday deadline without enabling any streaks or sending SMS.
begin;
create schema if not exists workday_private;
revoke all on schema workday_private from public,anon,authenticated,service_role;
create function workday_private.require_deadline_manager()
returns uuid language plpgsql stable set search_path=pg_catalog as $$
declare v_actor uuid:=auth.uid();
begin
 if v_actor is null or not exists(select 1 from public.profiles p where p.id=v_actor and p.active is true and p.role='manager') then
   raise exception 'Active Management access required' using errcode='42501';
 end if;
 return v_actor;
end
$$;
revoke all on function workday_private.require_deadline_manager() from public,anon,authenticated,service_role;
do $$
begin
 if not exists(select 1 from public.sales_daily_digest_settings where singleton and morning_time>time '09:30') then
  raise exception 'Confirm the morning report is scheduled after 09:30 before installing';
 end if;
end
$$;
create table workday_private.planning_deadline (
 revision bigint generated always as identity primary key,
 effective_on date not null,
 cutoff time not null check (cutoff between time '08:00' and time '16:59' and extract(second from cutoff)=0),
 changed_by uuid references public.profiles(id),
 changed_at timestamptz not null default clock_timestamp()
);
insert into workday_private.planning_deadline(effective_on,cutoff) values('-infinity',time '09:30');
alter table workday_private.planning_deadline enable row level security;
revoke all on workday_private.planning_deadline from public,anon,authenticated,service_role;
revoke all on sequence workday_private.planning_deadline_revision_seq from public,anon,authenticated,service_role;
create function workday_private.deadline_for(p_day date)
returns workday_private.planning_deadline language sql stable set search_path=pg_catalog as $$
 select d from workday_private.planning_deadline d where d.effective_on<=p_day
 order by d.effective_on desc,d.revision desc limit 1
$$;
revoke all on function workday_private.deadline_for(date) from public,anon,authenticated,service_role;
create function public.read_workday_deadline_settings()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog set row_security=off as $$
declare
 v_now date:=(statement_timestamp() at time zone 'Africa/Accra')::date;
 v_current workday_private.planning_deadline%rowtype;
 v_next workday_private.planning_deadline%rowtype;
 v_report time;
begin
 perform workday_private.require_deadline_manager();
 select * into v_current from workday_private.deadline_for(v_now);
 select * into v_next from workday_private.deadline_for(v_now+1);
 select morning_time into v_report from public.sales_daily_digest_settings where singleton;
 return jsonb_build_object('current',to_char(v_current.cutoff,'HH24:MI'),'next',to_char(v_next.cutoff,'HH24:MI'),
    'revision',v_next.revision::text,'next_day',v_now+1,'report',to_char(v_report,'HH24:MI'));
end
$$;
create function public.set_workday_deadline(p_cutoff text,p_expected text)
returns text language plpgsql security definer set search_path=pg_catalog set row_security=off as $$
declare
 v_actor uuid:=workday_private.require_deadline_manager();
 v_now date;
 v_cutoff time;
 v_report time;
 v_next workday_private.planning_deadline%rowtype;
begin
 if p_cutoff is null or p_cutoff !~ '^(0[89]|1[0-6]):[0-5][0-9]$'
   or p_expected is null or p_expected !~ '^[0-9]{1,19}$' then
    raise exception 'Enter a Ghana-time cutoff from 08:00 to 16:59' using errcode='22023';
 end if;
 if not pg_try_advisory_xact_lock(hashtextextended('workday-planning-deadline-v1',0)) then return 'retry_busy'; end if;
 begin lock table public.sales_daily_digest_settings in share mode nowait;
 exception when lock_not_available then return 'retry_busy'; end;
 perform workday_private.require_deadline_manager();
 v_now:=(clock_timestamp() at time zone 'Africa/Accra')::date;
 v_cutoff:=p_cutoff::time;
 select * into v_next from workday_private.deadline_for(v_now+1);
 if v_next.revision::text is distinct from p_expected then return 'refresh_required'; end if;
 if v_next.cutoff=v_cutoff then return 'no_change'; end if;
 select morning_time into v_report from public.sales_daily_digest_settings where singleton;
 if v_report is null then return 'report_time_unverified'; end if;
 if v_cutoff>=v_report then return 'must_precede_report'; end if;
 insert into workday_private.planning_deadline(effective_on,cutoff,changed_by) values(v_now+1,v_cutoff,v_actor);
 return 'scheduled';
end
$$;
revoke all on function public.read_workday_deadline_settings(),public.set_workday_deadline(text,text) from public,anon,authenticated,service_role;
grant execute on function public.read_workday_deadline_settings(),public.set_workday_deadline(text,text) to authenticated;
-- Keep future edits made through the separate Digest screen in order too.
-- This guard does not fire for evening-only edits.
create function workday_private.check_morning_report_order()
returns trigger language plpgsql security definer set search_path=pg_catalog set row_security=off as $$
declare
 v_day date:=(clock_timestamp() at time zone 'Africa/Accra')::date;
 v_current time;
 v_next time;
begin
 select cutoff into v_current from workday_private.deadline_for(v_day);
 select cutoff into v_next from workday_private.deadline_for(v_day+1);
 if new.morning_time<=greatest(v_current,v_next) then
   raise exception 'Morning Management report must follow the staff plan deadline' using errcode='22023';
 end if;
 return new;
end
$$;
revoke all on function workday_private.check_morning_report_order() from public,anon,authenticated,service_role;
create trigger streak_digest_order_guard before update of morning_time on public.sales_daily_digest_settings
 for each row when (old.morning_time is distinct from new.morning_time)
 execute function workday_private.check_morning_report_order();
commit;
