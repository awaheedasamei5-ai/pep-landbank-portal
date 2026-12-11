begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('company-news-pdf','company-news-pdf',false,6000000,array['application/pdf'])
on conflict(id) do nothing;
do $$begin
  if not exists(select 1 from storage.buckets where id='company-news-pdf' and not public
    and file_size_limit=6000000 and allowed_mime_types=array['application/pdf']) then
    raise exception 'Company News PDF bucket must be private and size-limited';
  end if;
end$$;
alter table public.announcements add column company_news_pdf_attached boolean not null default false;
create table public.company_news_pdf (
  announcement_id uuid primary key references public.announcements(id) on delete cascade,
  object_name text not null unique check (object_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.pdf$'),
  file_name text not null check(file_name ~ '^[A-Za-z0-9][A-Za-z0-9 _().-]{0,91}\.pdf$'),
  file_bytes integer not null check(file_bytes between 16 and 6000000)
);
alter table public.company_news_pdf enable row level security;
revoke all on public.company_news_pdf from public,anon,authenticated;

create function public.company_news_pdf_readable(p_object text)
returns boolean language sql stable security definer set search_path='' set row_security=off as $$
 select exists(select 1 from public.company_news_pdf a
   where a.object_name=p_object and public.company_news_discussion_readable(a.announcement_id))
$$;
revoke all on function public.company_news_pdf_readable(text) from public,anon;
grant execute on function public.company_news_pdf_readable(text) to authenticated;
create policy company_news_pdf_select on storage.objects for select to authenticated
using (bucket_id='company-news-pdf' and public.company_news_pdf_readable(name));
create policy company_news_pdf_insert on storage.objects for insert to authenticated
with check(bucket_id='company-news-pdf' and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.pdf$'
  and split_part(name,'/',1)=(select auth.uid())::text
  and exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and p.role='manager'));

create function public.get_company_news_pdf(p_id uuid)
returns jsonb language sql stable security definer set search_path='' set row_security=off as $$
 select jsonb_build_object('object_name',d.object_name,'file_name',d.file_name,'file_bytes',d.file_bytes)
 from public.company_news_pdf d
 where d.announcement_id=p_id and public.company_news_discussion_readable(p_id)
$$;
revoke all on function public.get_company_news_pdf(uuid) from public,anon;
grant execute on function public.get_company_news_pdf(uuid) to authenticated;

create function public.publish_company_news_with_pdf(
 p_request_id uuid,p_title text,p_body text,p_category text,p_audience text,p_publish_at timestamptz,p_expires_at timestamptz,
 p_feature boolean,p_summary text,p_pdf_object text,p_pdf_name text,
 p_video_object text,p_transcript text,p_alt text,p_full text,p_thumb text
)
returns uuid language plpgsql security definer set search_path='' set row_security=off as $$
declare v_user uuid:=(select auth.uid()); v_id uuid; v_bytes integer;
begin
  if not exists(select 1 from public.profiles p where p.id=v_user and p.active and p.role='manager')
  then raise exception 'Management access required' using errcode='42501';end if;
  if p_request_id is null or p_pdf_object is null or p_pdf_object <> v_user::text||'/'||p_request_id::text||'.pdf'
     or p_pdf_name is null or p_pdf_name !~ '^[A-Za-z0-9][A-Za-z0-9 _().-]{0,91}\.pdf$'
  then raise exception 'Invalid PDF attachment' using errcode='22023';end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('company-news-pdf:'||p_pdf_object,0));
  select announcement_id into v_id from public.company_news_pdf where object_name=p_pdf_object;
  if found then return v_id;end if;
  select case when o.metadata->>'size' ~ '^[0-9]{1,8}$' then (o.metadata->>'size')::int end
    into v_bytes from storage.objects o where o.bucket_id='company-news-pdf' and o.name=p_pdf_object
    and o.metadata->>'mimetype'='application/pdf';
  if v_bytes is null or v_bytes not between 16 and 6000000
  then raise exception 'The private PDF upload could not be verified' using errcode='22023';end if;

  if p_video_object is null then
   v_id:=public.publish_company_news(p_request_id,p_title,p_body,p_category,p_audience,p_publish_at,p_expires_at,p_feature,p_summary,p_alt,p_full,p_thumb);
  else
   v_id:=public.publish_company_news_video(p_title,p_body,p_category,p_audience,p_publish_at,p_expires_at,p_feature,p_summary,p_video_object,p_transcript,p_alt,p_full,p_thumb);
  end if;

  insert into public.company_news_pdf(announcement_id,object_name,file_name,file_bytes)
  values(v_id,p_pdf_object,p_pdf_name,v_bytes);
  update public.announcements set company_news_pdf_attached=true where id=v_id;
  return v_id;
end$$;
revoke all on function public.publish_company_news_with_pdf(uuid,text,text,text,text,timestamptz,timestamptz,boolean,text,text,text,text,text,text,text,text) from public,anon;
grant execute on function public.publish_company_news_with_pdf(uuid,text,text,text,text,timestamptz,timestamptz,boolean,text,text,text,text,text,text,text,text) to authenticated;
create or replace function public.get_company_news_story(p_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('body',a.body,'artwork',public.read_company_news_image(a.id,false),'has_video',a.company_news_video_attached,'has_pdf',a.company_news_pdf_attached,'legacy_artwork',case
    when octet_length(a.image_b64)<=1500000 and a.image_b64 ~ '^data:image/(png|jpeg|webp);base64,'
    then a.image_b64 else null end)
 from public.announcements a
 where exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active)
   and a.id=p_id and a.feature_on_home and a.active and a.publish_at<=now()
   and (a.expires_at is null or a.expires_at>now())
   and (a.audience in ('all','staff') or public.my_role()='manager')
$$;
commit;
