begin;
alter table public.announcement_comments add column hidden_at timestamptz;

-- Legacy direct reads must respect moderation too. Regular authenticated users
-- cannot set the hidden flag or update existing comments through the table.
create policy company_news_hide_legacy_read on public.announcement_comments
  as restrictive for select to authenticated
  using (hidden_at is null or exists (
    select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and p.role='manager'
  ));
create policy company_news_hide_legacy_insert on public.announcement_comments
  as restrictive for insert to authenticated with check (hidden_at is null);
create policy company_news_moderation_only_update on public.announcement_comments
  as restrictive for update to authenticated using (false) with check (false);

create table public.company_news_comment_moderation (
  event_id bigint generated always as identity primary key,
  announcement_id uuid not null,
  comment_id uuid not null,
  manager_id uuid not null,
  action text not null check(action in ('hide','restore')),
  occurred_at timestamptz not null default now()
);
alter table public.company_news_comment_moderation enable row level security;
revoke all on public.company_news_comment_moderation from public,anon,authenticated;

create or replace function public.get_company_news_discussion(p_id uuid,p_before_at timestamptz default null,p_before_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' set row_security=off as $$
declare v_user uuid:=(select auth.uid()); v_post boolean; v_manage boolean;
begin
 if not public.company_news_discussion_readable(p_id) then return null;end if;
 if (p_before_at is null)<>(p_before_id is null) then raise exception 'Invalid page cursor' using errcode='22023';end if;
 select (p.role='manager' or public.has_permission('announcements.comment')),p.role='manager' into v_post,v_manage
 from public.profiles p where p.id=v_user and p.active;
 return (
  with page as (
    select c.id,c.author_name,left(c.body,2000) as body,c.created_at,(c.hidden_at is not null) as hidden from public.announcement_comments c
    where c.announcement_id=p_id and (v_manage or c.hidden_at is null) and (p_before_at is null or (c.created_at,c.id)<(p_before_at,p_before_id))
    order by c.created_at desc,c.id desc limit 13
  ), visible as (select * from page order by created_at desc,id desc limit 12)
  select jsonb_build_object('can_post',coalesce(v_post,false),
   'can_moderate',coalesce(v_manage,false),
   'comment_count',(select count(*) from public.announcement_comments where announcement_id=p_id and hidden_at is null),
   'comments',coalesce((select jsonb_agg(to_jsonb(v) order by created_at desc,id desc) from visible v),'[]'::jsonb),
   'next',case when (select count(*) from page)>12 then
     (select jsonb_build_object('at',created_at,'id',id) from visible order by created_at,id limit 1) else null end,
   'my_reaction',(select reaction from public.company_news_reactions where announcement_id=p_id and viewer_id=v_user),
   'reactions',coalesce((select jsonb_object_agg(reaction,count) from (
    select reaction,count(*) from public.company_news_reactions where announcement_id=p_id group by reaction
   ) counted),'{}'::jsonb))
 );
end $$;

-- Explicit target state, not a toggle: retries after a lost response are safe.
create function public.set_company_news_comment_hidden(p_id uuid,p_comment uuid,p_hidden boolean)
returns boolean language plpgsql security definer set search_path='' set row_security=off as $$
declare v_actor uuid:=(select auth.uid()); v_current boolean;
begin
 if not exists(select 1 from public.profiles p where p.id=v_actor and p.active and p.role='manager')
 then raise exception 'Management access required' using errcode='42501'; end if;
 if p_id is null or p_comment is null or p_hidden is null
 then raise exception 'Missing moderation decision' using errcode='22023'; end if;
 perform 1 from public.announcements where id=p_id for share;
 if not public.company_news_discussion_readable(p_id)
 then raise exception 'Discussion is no longer available' using errcode='42501'; end if;
 select hidden_at is not null into v_current from public.announcement_comments
 where announcement_id=p_id and id=p_comment for update;
 if not found then raise exception 'Comment not found in this discussion' using errcode='P0002'; end if;
 if v_current is distinct from p_hidden then
   update public.announcement_comments set hidden_at=case when p_hidden then now() else null end
   where id=p_comment and announcement_id=p_id;
   insert into public.company_news_comment_moderation(announcement_id,comment_id,manager_id,action)
   values(p_id,p_comment,v_actor,case when p_hidden then 'hide' else 'restore' end);
 end if;
 return p_hidden;
end $$;
revoke all on function public.set_company_news_comment_hidden(uuid,uuid,boolean) from public,anon;
grant execute on function public.set_company_news_comment_hidden(uuid,uuid,boolean) to authenticated;
commit;
