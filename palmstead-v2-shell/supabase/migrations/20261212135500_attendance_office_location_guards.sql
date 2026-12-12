-- Local candidate. Apply only after staging validation; no production changes.
begin;
create schema if not exists attendance_config_private;
revoke all on schema attendance_config_private from public,anon,authenticated,service_role;

create table attendance_config_private.office_location_audit (
 event_no bigint generated always as identity primary key,
 office_id uuid not null,
 actor_id uuid not null references public.profiles(id),
 changed_at timestamptz not null default clock_timestamp(),
 action text not null check(action in ('created','updated','deactivated','reactivated')),
 pin_changed boolean not null,
 radius_changed boolean not null
);
alter table attendance_config_private.office_location_audit enable row level security;
revoke all on attendance_config_private.office_location_audit from public,anon,authenticated,service_role;

-- Older settings, if any, are not silently rewritten. New edits must be valid.
alter table public.office_locations add constraint office_name_valid
 check (length(btrim(name)) between 2 and 80) not valid;
alter table public.office_locations add constraint office_point_valid
 check (lat between -90 and 90 and lng between -180 and 180 and (lat<>0 or lng<>0)) not valid;
alter table public.office_locations add constraint office_radius_valid
 check (radius_meters between 25 and 2000) not valid;

-- Check-in needs a signed-in read of locations. Save guards do not rely on
-- whether the Management screen is visible. Keep inactive locations for audit.
revoke all on public.office_locations from anon;
revoke delete on public.office_locations from authenticated,service_role;
drop policy if exists office_locations_del on public.office_locations;

create function attendance_config_private.guard_office_save()
returns trigger language plpgsql security definer set search_path=pg_catalog set row_security=off as $$
declare v_actor uuid:=auth.uid(); v_manager record;
begin
 select p.agent_key,p.name into v_manager from public.profiles p
   where p.id=v_actor and p.active is true and p.role='manager';
 if not found then raise exception 'Active Management access required' using errcode='42501'; end if;
 new.name:=btrim(new.name);
 if tg_op='INSERT' then
   new.created_at:=statement_timestamp();
   new.created_by:=v_manager.agent_key;
   new.created_by_name:=v_manager.name;
 else
   new.id:=old.id;
   new.created_at:=old.created_at;
   new.created_by:=old.created_by;
   new.created_by_name:=old.created_by_name;
 end if;
 return new;
end
$$;
create function attendance_config_private.audit_office_save()
returns trigger language plpgsql security definer set search_path=pg_catalog set row_security=off as $$
begin
 if tg_op='INSERT' then
   insert into attendance_config_private.office_location_audit(office_id,actor_id,action,pin_changed,radius_changed)
   values(new.id,auth.uid(),'created',true,true);
 elsif (new.name,new.lat,new.lng,new.radius_meters,new.is_active) is distinct from (old.name,old.lat,old.lng,old.radius_meters,old.is_active) then
   insert into attendance_config_private.office_location_audit(office_id,actor_id,action,pin_changed,radius_changed)
   values(new.id,auth.uid(),case when old.is_active and not new.is_active then 'deactivated'
          when new.is_active and not old.is_active then 'reactivated' else 'updated' end,
     (new.lat,new.lng) is distinct from(old.lat,old.lng),new.radius_meters is distinct from old.radius_meters);
 end if;
 return null;
end
$$;
create trigger office_location_guard before insert or update on public.office_locations
 for each row execute function attendance_config_private.guard_office_save();
create trigger office_location_audit after insert or update on public.office_locations
 for each row execute function attendance_config_private.audit_office_save();
revoke all on function attendance_config_private.guard_office_save(),attendance_config_private.audit_office_save()
 from public,anon,authenticated,service_role;
commit;
