-- Local staging candidate. No legacy record is rewritten by this migration.
begin;
alter table public.attendance_log add column sign_in_location_status text
 check(sign_in_location_status in ('inside','outside','unverified'));
alter table public.attendance_log add column sign_out_location_status text
 check(sign_out_location_status in ('inside','outside','unverified'));
alter table public.attendance_log add column sign_in_office_id uuid;
alter table public.attendance_log add column sign_out_office_id uuid;

create function attendance_config_private.classify_office_position(p_lat double precision,p_lng double precision,p_accuracy double precision)
returns table(classification text,office_id uuid)
language plpgsql stable set search_path=pg_catalog set row_security=off as $$
declare v_office uuid;v_configured integer;v_valid integer;v_certainly_outside boolean;
begin
 if p_lat is null or p_lng is null or p_accuracy is null
   or not (p_lat between -90 and 90 and p_lng between -180 and 180 and (p_lat<>0 or p_lng<>0) and p_accuracy>0 and p_accuracy<=10000) then
   return query select 'unverified',null::uuid;return;
 end if;
 select count(*)::int,count(*) filter(where lat between -90 and 90 and lng between -180 and 180 and (lat<>0 or lng<>0)
      and radius_meters between 25 and 2000)::int
 into v_configured,v_valid from public.office_locations where is_active;
 if v_configured=0 or v_configured<>v_valid then return query select 'unverified',null::uuid;return; end if;
 select o.id into v_office from public.office_locations o
 where o.is_active and public.haversine_meters(o.lat,o.lng,p_lat,p_lng)+p_accuracy<=o.radius_meters
 order by public.haversine_meters(o.lat,o.lng,p_lat,p_lng),o.id limit 1;
 if found then return query select 'inside',v_office;return;end if;
 select bool_and(public.haversine_meters(o.lat,o.lng,p_lat,p_lng)-p_accuracy>o.radius_meters)
 into v_certainly_outside from public.office_locations o where o.is_active;
 return query select case when v_certainly_outside then 'outside' else 'unverified' end,null::uuid;
end
$$;

create or replace function public.recompute_attendance_offsite()
returns trigger language plpgsql security definer set search_path=pg_catalog set row_security=off as $$
declare
 v_manager boolean:=coalesce(public.my_role()='manager',false);
 v_actor_key text;
 v_scope_changed boolean:=false;
 v_observed timestamptz:=clock_timestamp();
 v_day date:=(v_observed at time zone 'Africa/Accra')::date;
begin
 select p.agent_key into v_actor_key from public.profiles p where p.id=auth.uid() and p.active;
 if tg_op='UPDATE' then
   v_scope_changed:=(old.staff_key,old.work_date) is distinct from (new.staff_key,new.work_date);
   if old.id is distinct from new.id or (v_scope_changed and not v_manager) then
     raise exception 'Attendance owner and date need Management correction.' using errcode='42501';
   end if;
   if old.sign_in_at is not null and
     (old.sign_in_at, old.sign_in_lat, old.sign_in_lng, old.sign_in_accuracy_meters, old.sign_in_reason)
     is distinct from (new.sign_in_at, new.sign_in_lat, new.sign_in_lng, new.sign_in_accuracy_meters, new.sign_in_reason)
     and not v_manager then raise exception 'Use Attendance corrections to change a recorded check-in.' using errcode='42501'; end if;
   if old.sign_out_at is not null and
     (old.sign_out_at, old.sign_out_lat, old.sign_out_lng, old.sign_out_accuracy_meters, old.sign_out_reason)
     is distinct from (new.sign_out_at, new.sign_out_lat, new.sign_out_lng, new.sign_out_accuracy_meters, new.sign_out_reason)
     and not v_manager then raise exception 'Use Attendance corrections to change a recorded check-out.' using errcode='42501'; end if;

   if old.sign_in_at is not null or new.sign_in_at is null then
     new.sign_in_location_status:=old.sign_in_location_status;
     new.sign_in_office_id:=old.sign_in_office_id;
     new.is_off_site_in:=old.is_off_site_in;
     if v_scope_changed or (old.sign_in_at,old.sign_in_lat,old.sign_in_lng,old.sign_in_accuracy_meters)
       is distinct from (new.sign_in_at,new.sign_in_lat,new.sign_in_lng,new.sign_in_accuracy_meters) then
       new.sign_in_location_status:=case when new.sign_in_at is null then null else 'unverified' end;
       new.sign_in_office_id:=null;new.is_off_site_in:=null;
     end if;
   elsif v_actor_key is null or new.staff_key is distinct from v_actor_key or new.work_date is distinct from v_day or not isfinite(new.sign_in_at)
        or (new.sign_in_at at time zone 'Africa/Accra')::date<>v_day
        or abs(extract(epoch from (v_observed-new.sign_in_at)))>300 then
     -- A Management update to fill an absent punch is a correction, not a live device fix.
     new.sign_in_location_status:='unverified';new.sign_in_office_id:=null;new.is_off_site_in:=null;
   else
     select classification,office_id into new.sign_in_location_status,new.sign_in_office_id
      from attendance_config_private.classify_office_position(new.sign_in_lat,new.sign_in_lng,new.sign_in_accuracy_meters);
     new.is_off_site_in:=case new.sign_in_location_status when 'inside' then false when 'outside' then true end;
   end if;

   if old.sign_out_at is not null or new.sign_out_at is null then
     new.sign_out_location_status:=old.sign_out_location_status;
     new.sign_out_office_id:=old.sign_out_office_id;
     new.is_off_site_out:=old.is_off_site_out;
     if v_scope_changed or (old.sign_out_at,old.sign_out_lat,old.sign_out_lng,old.sign_out_accuracy_meters)
       is distinct from (new.sign_out_at,new.sign_out_lat,new.sign_out_lng,new.sign_out_accuracy_meters) then
       new.sign_out_location_status:=case when new.sign_out_at is null then null else 'unverified' end;
       new.sign_out_office_id:=null;new.is_off_site_out:=null;
     end if;
   elsif v_actor_key is null or new.staff_key is distinct from v_actor_key or new.work_date is distinct from v_day or not isfinite(new.sign_out_at)
        or (new.sign_out_at at time zone 'Africa/Accra')::date<>v_day
        or abs(extract(epoch from (v_observed-new.sign_out_at)))>300 then
     new.sign_out_location_status:='unverified';new.sign_out_office_id:=null;new.is_off_site_out:=null;
   else
     select classification,office_id into new.sign_out_location_status,new.sign_out_office_id
      from attendance_config_private.classify_office_position(new.sign_out_lat,new.sign_out_lng,new.sign_out_accuracy_meters);
     new.is_off_site_out:=case new.sign_out_location_status when 'inside' then false when 'outside' then true end;
   end if;
 else
   new.sign_in_location_status:=null;new.sign_in_office_id:=null;new.is_off_site_in:=null;
   new.sign_out_location_status:=null;new.sign_out_office_id:=null;new.is_off_site_out:=null;
   if new.sign_in_at is not null and (v_actor_key is null or new.staff_key is distinct from v_actor_key or new.work_date is distinct from v_day or not isfinite(new.sign_in_at)
        or (new.sign_in_at at time zone 'Africa/Accra')::date<>v_day
        or abs(extract(epoch from (v_observed-new.sign_in_at)))>300) then
     new.sign_in_location_status:='unverified';
   elsif new.sign_in_at is not null then
     select classification,office_id into new.sign_in_location_status,new.sign_in_office_id
      from attendance_config_private.classify_office_position(new.sign_in_lat,new.sign_in_lng,new.sign_in_accuracy_meters);
     new.is_off_site_in:=case new.sign_in_location_status when 'inside' then false when 'outside' then true end;
   end if;
   if new.sign_out_at is not null and (v_actor_key is null or new.staff_key is distinct from v_actor_key or new.work_date is distinct from v_day or not isfinite(new.sign_out_at)
        or (new.sign_out_at at time zone 'Africa/Accra')::date<>v_day
        or abs(extract(epoch from (v_observed-new.sign_out_at)))>300) then
     new.sign_out_location_status:='unverified';
   elsif new.sign_out_at is not null then
     select classification,office_id into new.sign_out_location_status,new.sign_out_office_id
      from attendance_config_private.classify_office_position(new.sign_out_lat,new.sign_out_lng,new.sign_out_accuracy_meters);
     new.is_off_site_out:=case new.sign_out_location_status when 'inside' then false when 'outside' then true end;
   end if;
 end if;
 -- If the fence changed after the browser checked, fail with this reason
 -- instead of silently saving a definite off-site punch with no explanation.
 if (tg_op='INSERT' and new.sign_in_location_status='outside' or
      tg_op='UPDATE' and old.sign_in_at is null and new.sign_in_location_status='outside')
    and nullif(btrim(new.sign_in_reason),'') is null then
    raise exception 'Add an off-site reason before saving the check-in.' using errcode='P3001';
 end if;
 if (tg_op='INSERT' and new.sign_out_location_status='outside' or
      tg_op='UPDATE' and old.sign_out_at is null and new.sign_out_location_status='outside')
    and nullif(btrim(new.sign_out_reason),'') is null then
    raise exception 'Add an off-site reason before saving the check-out.' using errcode='P3001';
 end if;
 return new;
end
$$;
revoke all on function attendance_config_private.classify_office_position(double precision,double precision,double precision),
 public.recompute_attendance_offsite() from public,anon,authenticated,service_role;
commit;
