begin;
-- Existing posts are not featured automatically. Old links and receipts stay valid.
alter table public.announcements add column if not exists feature_on_home boolean not null default false;
alter table public.announcements add column if not exists home_summary text;
alter table public.announcements add constraint company_news_home_summary_length check (home_summary is null or char_length(home_summary)<=240);
create index company_news_feature_window on public.announcements(publish_at desc,id)
  where active and feature_on_home;

create function public.get_company_news_home()
returns jsonb
language sql stable security invoker set search_path=''
as $$
 select jsonb_build_object('server_now',now(),'items',coalesce((
   select jsonb_agg(jsonb_build_object('id',n.id,'headline',n.title,'summary',n.home_summary,
     'category',n.category,'published_at',n.publish_at,'expires_at',n.expires_at)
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
revoke all on function public.get_company_news_home() from public,anon;
grant execute on function public.get_company_news_home() to authenticated;

create function public.get_company_news_story(p_id uuid)
returns jsonb
language sql stable security invoker set search_path=''
as $$
 select jsonb_build_object('body',a.body,'legacy_artwork',case
    when octet_length(a.image_b64)<=1500000 and a.image_b64 ~ '^data:image/(png|jpeg|webp);base64,'
    then a.image_b64 else null end)
 from public.announcements a
 where exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active)
   and a.id=p_id and a.feature_on_home and a.active and a.publish_at<=now()
   and (a.expires_at is null or a.expires_at>now())
   and (a.audience in ('all','staff') or public.my_role()='manager')
$$;
revoke all on function public.get_company_news_story(uuid) from public,anon;
grant execute on function public.get_company_news_story(uuid) to authenticated;
commit;
