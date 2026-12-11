begin;
-- Media bytes never enter the announcement feed or the article document.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('company-news-video','company-news-video',false,6000000,array['video/mp4'])
on conflict(id) do nothing;
do $$ begin
  if not exists(select 1 from storage.buckets where id='company-news-video' and not public
    and file_size_limit=6000000 and allowed_mime_types=array['video/mp4']) then
    raise exception 'Company News video bucket must be private and size-limited';
  end if;
end $$;
alter table public.announcements add column if not exists company_news_video_attached boolean not null default false;
create table public.company_news_video (
  announcement_id uuid primary key references public.announcements(id) on delete cascade,
  object_name text unique not null check (object_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.mp4$'),
  transcript text not null check (char_length(trim(transcript)) between 1 and 4000)
);
alter table public.company_news_video enable row level security;
revoke all on public.company_news_video from public,anon,authenticated;

-- This is used by both the descriptor and Storage read policy. Nothing is
-- returned before the actual publication boundary, even for Management.
create function public.company_news_video_readable(p_object text)
returns boolean language sql stable security definer set search_path='' set row_security=off as $$
 select exists (
   select 1 from public.company_news_video m
   join public.announcements a on a.id=m.announcement_id
   join public.profiles p on p.id=(select auth.uid()) and p.active
   where m.object_name=p_object and a.active and a.publish_at<=now() and (a.expires_at is null or a.expires_at>now())
     and (p.role='manager' or (a.audience in ('all','staff') and public.has_permission('announcements.view')))
 )
$$;
revoke all on function public.company_news_video_readable(text) from public,anon;
grant execute on function public.company_news_video_readable(text) to authenticated;

create policy company_news_video_select on storage.objects for select to authenticated
using (bucket_id='company-news-video' and public.company_news_video_readable(name));
create policy company_news_video_insert on storage.objects for insert to authenticated
with check (bucket_id='company-news-video' and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.mp4$'
  and split_part(name,'/',1)=(select auth.uid())::text
  and exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and p.role='manager'));

create function public.get_company_news_video(p_id uuid)
returns jsonb language sql stable security definer set search_path='' set row_security=off as $$
 select jsonb_build_object('object_name',m.object_name,'transcript',m.transcript)
 from public.company_news_video m where m.announcement_id=p_id and public.company_news_video_readable(m.object_name)
$$;
revoke all on function public.get_company_news_video(uuid) from public,anon;
grant execute on function public.get_company_news_video(uuid) to authenticated;

create function public.publish_company_news_video(
  p_title text,p_body text,p_category text,p_audience text,p_publish_at timestamptz,p_expires_at timestamptz,
  p_feature boolean,p_summary text,p_object text,p_transcript text,p_alt text default null,p_full text default null,p_thumb text default null
) returns uuid language plpgsql security definer set search_path='' set row_security=off as $$
declare v_actor text; v_auth uuid := (select auth.uid()); v_id uuid;
begin
  select agent_key into v_actor from public.profiles where id=v_auth and active and role='manager';
  if v_actor is null then raise exception 'Only active Management can publish company news video' using errcode='42501'; end if;
  if p_object is null or p_object !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.mp4$'
     or split_part(p_object,'/',1)<>v_auth::text
     or p_transcript is null or char_length(trim(p_transcript)) not between 1 and 4000
     or not exists (select 1 from storage.objects o where o.bucket_id='company-news-video' and o.name=p_object
       and o.metadata->>'mimetype'='video/mp4' and (o.metadata->>'size') ~ '^[0-9]{1,8}$'
       and (case when (o.metadata->>'size') ~ '^[0-9]{1,8}$' then (o.metadata->>'size')::integer else 0 end) between 16 and 6000000)
  then raise exception 'The private video upload or transcript could not be verified' using errcode='22023'; end if;

  -- A lost response may be retried with the same uploaded object, not a duplicate post.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_object,981240));
  select announcement_id into v_id from public.company_news_video where object_name=p_object;
  if found then return v_id; end if;
  if p_full is not null or p_thumb is not null or p_alt is not null then
    v_id := public.publish_company_news_image(p_title,p_body,p_category,p_audience,p_publish_at,p_expires_at,p_feature,p_summary,p_alt,p_full,p_thumb);
    update public.announcements set company_news_video_attached=true where id=v_id;
  else
    if p_title is null or char_length(trim(p_title)) not between 1 and 160
       or p_body is null or char_length(trim(p_body)) not between 1 and 10000
       or p_category is null or p_category not in ('general','ooo','event','closure','celebrate','newjoiner','policy','urgent','meeting','it')
       or p_audience is null or p_audience not in ('staff','all','management') or p_publish_at is null
       or (p_expires_at is not null and p_expires_at<=p_publish_at) or char_length(p_summary)>240
    then raise exception 'Invalid company news post' using errcode='22023'; end if;
    insert into public.announcements(title,body,category,audience,publish_at,expires_at,active,feature_on_home,home_summary,created_by,company_news_video_attached)
    values(trim(p_title),trim(p_body),p_category,p_audience,p_publish_at,p_expires_at,true,coalesce(p_feature,false),nullif(trim(p_summary),''),v_actor,true)
    returning id into v_id;
  end if;
  insert into public.company_news_video(announcement_id,object_name,transcript)
  values(v_id,p_object,trim(p_transcript));
  return v_id;
end $$;
revoke all on function public.publish_company_news_video(text,text,text,text,timestamptz,timestamptz,boolean,text,text,text,text,text,text) from public,anon;
grant execute on function public.publish_company_news_video(text,text,text,text,timestamptz,timestamptz,boolean,text,text,text,text,text,text) to authenticated;

create or replace function public.get_company_news_home()
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('server_now',now(),'items',coalesce((
   select jsonb_agg(jsonb_build_object('id',n.id,'headline',n.title,'summary',n.home_summary,
     'category',n.category,'published_at',n.publish_at,'expires_at',n.expires_at,
     'thumbnail',public.read_company_news_image(n.id,true),'has_video',n.company_news_video_attached)
     order by (n.category='urgent') desc,n.publish_at desc,n.id)
   from (
     select a.id,a.title,a.home_summary,a.category,a.publish_at,a.expires_at,a.company_news_video_attached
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
 select jsonb_build_object('body',a.body,'artwork',public.read_company_news_image(a.id,false),'has_video',a.company_news_video_attached,'legacy_artwork',case
    when octet_length(a.image_b64)<=1500000 and a.image_b64 ~ '^data:image/(png|jpeg|webp);base64,'
    then a.image_b64 else null end)
 from public.announcements a
 where exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active)
   and a.id=p_id and a.feature_on_home and a.active and a.publish_at<=now()
   and (a.expires_at is null or a.expires_at>now())
   and (a.audience in ('all','staff') or public.my_role()='manager')
$$;
commit;
