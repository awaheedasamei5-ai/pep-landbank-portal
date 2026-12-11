begin;
-- Bounded, re-encoded image assets are private to the same published audience
-- as their parent. The write command commits the article and both copies atomically.
alter table public.announcements add column if not exists company_news_image_attached boolean not null default false;
create table public.company_news_images (
  announcement_id uuid primary key references public.announcements(id) on delete cascade,
  image_alt text not null check (char_length(trim(image_alt)) between 1 and 180),
  full_jpeg bytea not null check (octet_length(full_jpeg) between 4 and 500000 and substring(full_jpeg from 1 for 3)=decode('ffd8ff','hex')),
  thumb_jpeg bytea not null check (octet_length(thumb_jpeg) between 4 and 42000 and substring(thumb_jpeg from 1 for 3)=decode('ffd8ff','hex'))
);
alter table public.company_news_images enable row level security;
revoke all on public.company_news_images from public,anon,authenticated;

create function public.publish_company_news_image(
  p_title text,p_body text,p_category text,p_audience text,p_publish_at timestamptz,p_expires_at timestamptz,
  p_feature boolean,p_summary text,p_alt text,p_full text,p_thumb text
) returns uuid language plpgsql security definer set search_path='' set row_security=off as $$
declare v_actor text; v_id uuid;
begin
  select agent_key into v_actor from public.profiles where id=(select auth.uid()) and active and role='manager';
  if v_actor is null then raise exception 'Only active Management can publish company news' using errcode='42501'; end if;
  if p_title is null or char_length(trim(p_title)) not between 1 and 160
     or p_body is null or char_length(trim(p_body)) not between 1 and 10000
     or p_category is null or p_category not in ('general','ooo','event','closure','celebrate','newjoiner','policy','urgent','meeting','it')
     or p_audience is null or p_audience not in ('staff','all','management')
     or p_publish_at is null or (p_expires_at is not null and p_expires_at<=p_publish_at)
     or p_alt is null or char_length(trim(p_alt)) not between 1 and 180
     or char_length(p_summary)>240
     or p_full is null or p_thumb is null or octet_length(p_full)>666692 or octet_length(p_thumb)>56024
     or p_full !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$'
     or p_thumb !~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$'
  then raise exception 'Invalid company news or image' using errcode='22023'; end if;
  insert into public.announcements(title,body,category,audience,publish_at,expires_at,active,feature_on_home,home_summary,created_by,company_news_image_attached)
  values(trim(p_title),trim(p_body),p_category,p_audience,p_publish_at,p_expires_at,true,coalesce(p_feature,false),nullif(trim(p_summary),''),v_actor,true)
  returning id into v_id;
  insert into public.company_news_images(announcement_id,image_alt,full_jpeg,thumb_jpeg)
  values(v_id,trim(p_alt),decode(substring(p_full from 24),'base64'),decode(substring(p_thumb from 24),'base64'));
  return v_id;
end $$;
revoke all on function public.publish_company_news_image(text,text,text,text,timestamptz,timestamptz,boolean,text,text,text,text) from public,anon;
grant execute on function public.publish_company_news_image(text,text,text,text,timestamptz,timestamptz,boolean,text,text,text,text) to authenticated;

create function public.read_company_news_image(p_id uuid,p_thumb boolean)
returns jsonb language sql stable security definer set search_path='' set row_security=off as $$
 select jsonb_build_object('alt',m.image_alt,
   'src','data:image/jpeg;base64,'||replace(encode(case when p_thumb then m.thumb_jpeg else m.full_jpeg end,'base64'),chr(10),''))
 from public.company_news_images m
 join public.announcements a on a.id=m.announcement_id
 join public.profiles p on p.id=(select auth.uid()) and p.active
 where a.id=p_id and a.active and a.publish_at<=now() and (a.expires_at is null or a.expires_at>now())
   and ((p.role='manager') or (a.audience in ('staff','all') and public.has_permission('announcements.view')))
$$;
revoke all on function public.read_company_news_image(uuid,boolean) from public,anon;
grant execute on function public.read_company_news_image(uuid,boolean) to authenticated;

create or replace function public.get_company_news_home()
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('server_now',now(),'items',coalesce((
   select jsonb_agg(jsonb_build_object('id',n.id,'headline',n.title,'summary',n.home_summary,
     'category',n.category,'published_at',n.publish_at,'expires_at',n.expires_at,'thumbnail',public.read_company_news_image(n.id,true))
     order by (n.category='urgent') desc,n.publish_at desc,n.id)
   from (
     select a.id,a.title,a.home_summary,a.category,a.publish_at,a.expires_at
     from public.announcements a
     where exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active)
       and a.feature_on_home and a.active and a.publish_at<=now()
       and (a.expires_at is null or a.expires_at>now())
       and (a.audience in ('all','staff') or public.my_role()='manager')
     order by (a.category='urgent') desc,a.publish_at desc,a.id limit 3
   ) n
 ),'[]'::jsonb));
$$;

create or replace function public.get_company_news_story(p_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('body',a.body,'artwork',public.read_company_news_image(a.id,false),'legacy_artwork',case
    when octet_length(a.image_b64)<=1500000 and a.image_b64 ~ '^data:image/(png|jpeg|webp);base64,'
    then a.image_b64 else null end)
 from public.announcements a
 where exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active)
   and a.id=p_id and a.feature_on_home and a.active and a.publish_at<=now()
   and (a.expires_at is null or a.expires_at>now())
   and (a.audience in ('all','staff') or public.my_role()='manager')
$$;
commit;
