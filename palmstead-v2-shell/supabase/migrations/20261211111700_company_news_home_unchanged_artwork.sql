begin;
-- Keep the existing RPC untouched for older clients and web rollbacks.
-- Validators never grant access: resolve only the same live, featured
-- stories the current profile can read, before looking up their artwork.
create function public.get_company_news_home_cached(p_known jsonb default '{}'::jsonb)
returns jsonb language sql stable security definer set search_path='' set row_security=off as $$
 with viewer as (
   select p.role from public.profiles p where p.id=(select auth.uid()) and p.active
 ), featured as (
   select a.id,a.title,a.home_summary,a.category,a.publish_at,a.expires_at,a.company_news_video_attached
   from public.announcements a cross join viewer v
   where a.feature_on_home and a.active and a.publish_at<=now()
     and (a.expires_at is null or a.expires_at>now())
     and (v.role='manager' or (a.audience in ('all','staff') and public.has_permission('announcements.view')))
   order by (a.category='urgent') desc,a.publish_at desc,a.id limit 4
 ), art as (
   select n.*,m.image_alt,m.thumb_jpeg,
     case when m.announcement_id is not null then md5(m.thumb_jpeg)||'-'||md5(m.image_alt) end as revision
   from featured n left join public.company_news_images m on m.announcement_id=n.id
 )
 select jsonb_build_object('server_now',now(),'items',coalesce((
   select jsonb_agg(jsonb_build_object('id',id,'headline',title,'summary',home_summary,
     'category',category,'published_at',publish_at,'expires_at',expires_at,
     'has_video',company_news_video_attached,'thumbnail_revision',revision,
     'thumbnail',case when revision is not null and
       (case when jsonb_typeof(p_known)='object' and octet_length(p_known::text)<=512 then p_known->>id::text end)
       is distinct from revision
       then jsonb_build_object('alt',image_alt,'src','data:image/jpeg;base64,'||replace(encode(thumb_jpeg,'base64'),chr(10),''))
     end)
     order by (category='urgent') desc,publish_at desc,id)
   from art
 ),'[]'::jsonb))
$$;
revoke all on function public.get_company_news_home_cached(jsonb) from public,anon;
grant execute on function public.get_company_news_home_cached(jsonb) to authenticated;
-- Keep the existing full-video reader unchanged for explicit playback and rollback.
create function public.get_company_news_video_preview(p_id uuid)
returns jsonb language sql stable security definer set search_path='' set row_security=off as $$
 select jsonb_build_object('object_name',m.object_name)
 from public.company_news_video m
 join storage.objects o on o.bucket_id='company-news-video' and o.name=m.object_name
 where m.announcement_id=p_id and public.company_news_video_readable(m.object_name)
   and o.metadata->>'mimetype'='video/mp4'
   and (case when (o.metadata->>'size') ~ '^[0-9]{1,8}$'
      then (o.metadata->>'size')::integer else 0 end) between 16 and 300000
$$;
revoke all on function public.get_company_news_video_preview(uuid) from public,anon;
grant execute on function public.get_company_news_video_preview(uuid) to authenticated;
commit;
