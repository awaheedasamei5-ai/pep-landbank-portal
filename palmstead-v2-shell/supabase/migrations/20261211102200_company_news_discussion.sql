begin;
create table public.company_news_reactions (
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  reaction text not null check (reaction in ('acknowledge','like','celebrate')),
  primary key(announcement_id,viewer_id)
);
alter table public.company_news_reactions enable row level security;
revoke all on public.company_news_reactions from public,anon,authenticated;
create index if not exists company_news_comment_cursor on public.announcement_comments(announcement_id,created_at desc,id desc);

create function public.company_news_discussion_readable(p_id uuid)
returns boolean language sql stable security definer set search_path='' set row_security=off as $$
 select exists (
   select 1 from public.announcements a
   join public.profiles p on p.id=(select auth.uid()) and p.active
   where a.id=p_id and a.active and a.publish_at<=now() and (a.expires_at is null or a.expires_at>now())
     and (p.role='manager' or (a.audience in ('staff','all') and public.has_permission('announcements.view')))
 )
$$;
revoke all on function public.company_news_discussion_readable(uuid) from public,anon,authenticated;

create function public.get_company_news_discussion(p_id uuid,p_before_at timestamptz default null,p_before_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' set row_security=off as $$
declare v_user uuid:=(select auth.uid()); v_post boolean;
begin
 if not public.company_news_discussion_readable(p_id) then return null;end if;
 if (p_before_at is null)<>(p_before_id is null) then raise exception 'Invalid page cursor' using errcode='22023';end if;
 select (p.role='manager' or public.has_permission('announcements.comment')) into v_post
 from public.profiles p where p.id=v_user and p.active;
 return (
  with page as (
    select c.id,c.author_name,left(c.body,2000) as body,c.created_at from public.announcement_comments c
    where c.announcement_id=p_id and (p_before_at is null or (c.created_at,c.id)<(p_before_at,p_before_id))
    order by c.created_at desc,c.id desc limit 13
  ), visible as (select * from page order by created_at desc,id desc limit 12)
  select jsonb_build_object('can_post',coalesce(v_post,false),
   'comment_count',(select count(*) from public.announcement_comments where announcement_id=p_id),
   'comments',coalesce((select jsonb_agg(to_jsonb(v) order by created_at desc,id desc) from visible v),'[]'::jsonb),
   'next',case when (select count(*) from page)>12 then
     (select jsonb_build_object('at',created_at,'id',id) from visible order by created_at,id limit 1) else null end,
   'my_reaction',(select reaction from public.company_news_reactions where announcement_id=p_id and viewer_id=v_user),
   'reactions',coalesce((select jsonb_object_agg(reaction,count) from (
    select reaction,count(*) from public.company_news_reactions where announcement_id=p_id group by reaction
   ) counted),'{}'::jsonb))
 );
end $$;
revoke all on function public.get_company_news_discussion(uuid,timestamptz,uuid) from public,anon;
grant execute on function public.get_company_news_discussion(uuid,timestamptz,uuid) to authenticated;

create function public.post_company_news_comment(p_id uuid,p_comment uuid,p_body text)
returns uuid language plpgsql security definer set search_path='' set row_security=off as $$
declare v_user uuid:=(select auth.uid()); v_key text; v_name text; v_body text:=trim(p_body);
begin
 if p_comment is null or v_body is null or char_length(v_body) not between 1 and 2000
 then raise exception 'Invalid comment' using errcode='22023';end if;
 select p.agent_key,p.name into v_key,v_name from public.profiles p where p.id=v_user and p.active
  and (p.role='manager' or public.has_permission('announcements.comment'));
 if v_key is null or not public.company_news_discussion_readable(p_id) then
   raise exception 'Discussion is unavailable to this account' using errcode='42501';
 end if;
 perform 1 from public.announcements where id=p_id for share;
 if not public.company_news_discussion_readable(p_id) then raise exception 'Story no longer available' using errcode='42501';end if;
 insert into public.announcement_comments(id,announcement_id,author_key,author_name,body) values(p_comment,p_id,v_key,v_name,v_body)
 on conflict(id) do nothing;
 if not exists(select 1 from public.announcement_comments where id=p_comment and announcement_id=p_id and author_key=v_key and body=v_body)
 then raise exception 'Comment could not be confirmed' using errcode='23505';end if;
 return p_comment;
end $$;
revoke all on function public.post_company_news_comment(uuid,uuid,text) from public,anon;
grant execute on function public.post_company_news_comment(uuid,uuid,text) to authenticated;

create function public.set_company_news_reaction(p_id uuid,p_reaction text)
returns void language plpgsql security definer set search_path='' set row_security=off as $$
declare v_user uuid:=(select auth.uid());
begin
 if p_reaction is not null and p_reaction not in ('acknowledge','like','celebrate') then
   raise exception 'Unknown reaction' using errcode='22023';
 end if;
 if not exists(select 1 from public.profiles p where p.id=v_user and p.active
  and (p.role='manager' or public.has_permission('announcements.comment')))
  or not public.company_news_discussion_readable(p_id) then
  raise exception 'Discussion is unavailable to this account' using errcode='42501';
 end if;
 perform 1 from public.announcements where id=p_id for share;
 if not public.company_news_discussion_readable(p_id) then raise exception 'Story no longer available' using errcode='42501';end if;
 if p_reaction is null then delete from public.company_news_reactions where announcement_id=p_id and viewer_id=v_user;
 else insert into public.company_news_reactions(announcement_id,viewer_id,reaction) values(p_id,v_user,p_reaction)
   on conflict(announcement_id,viewer_id) do update set reaction=excluded.reaction;
 end if;
end $$;
revoke all on function public.set_company_news_reaction(uuid,text) from public,anon;
grant execute on function public.set_company_news_reaction(uuid,text) to authenticated;
commit;
