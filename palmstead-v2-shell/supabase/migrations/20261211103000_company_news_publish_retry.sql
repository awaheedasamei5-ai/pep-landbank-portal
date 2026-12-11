begin;
-- A receipt and its article commit together, so a lost HTTP response cannot make
-- a retry create another article. The original media procedures stay compatible.
create table public.company_news_publish_receipts (
  actor_id uuid not null,
  request_id uuid not null,
  announcement_id uuid not null,
  primary key (actor_id,request_id)
);
alter table public.company_news_publish_receipts enable row level security;
revoke all on public.company_news_publish_receipts from public,anon,authenticated;

create function public.publish_company_news(
  p_request_id uuid,p_title text,p_body text,p_category text,p_audience text,
  p_publish_at timestamptz,p_expires_at timestamptz,p_feature boolean,p_summary text,
  p_alt text,p_full text,p_thumb text
) returns uuid language plpgsql security definer set search_path='' set row_security=off as $$
declare v_auth uuid := (select auth.uid()); v_actor text; v_id uuid;
begin
  select agent_key into v_actor from public.profiles where id=v_auth and active and role='manager';
  if v_actor is null then raise exception 'Only active Management can publish company news' using errcode='42501'; end if;
  if p_request_id is null then raise exception 'Missing publication reference' using errcode='22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('company-news-publish:'||v_auth::text||':'||p_request_id::text,0));
  select announcement_id into v_id from public.company_news_publish_receipts where actor_id=v_auth and request_id=p_request_id;
  if found then return v_id; end if;
  if p_alt is not null or p_full is not null or p_thumb is not null then
    v_id := public.publish_company_news_image(p_title,p_body,p_category,p_audience,p_publish_at,p_expires_at,p_feature,p_summary,p_alt,p_full,p_thumb);
  else
    if p_title is null or char_length(trim(p_title)) not between 1 and 160
       or p_body is null or char_length(trim(p_body)) not between 1 and 10000
       or p_category is null or p_category not in ('general','ooo','event','closure','celebrate','newjoiner','policy','urgent','meeting','it')
       or p_audience is null or p_audience not in ('staff','all','management')
       or p_publish_at is null or (p_expires_at is not null and p_expires_at<=p_publish_at)
       or char_length(p_summary)>240
    then raise exception 'Invalid company news' using errcode='22023'; end if;
    insert into public.announcements(title,body,category,audience,publish_at,expires_at,active,feature_on_home,home_summary,created_by)
    values(trim(p_title),trim(p_body),p_category,p_audience,p_publish_at,p_expires_at,true,coalesce(p_feature,false),nullif(trim(p_summary),''),v_actor)
    returning id into v_id;
  end if;
  insert into public.company_news_publish_receipts(actor_id,request_id,announcement_id) values(v_auth,p_request_id,v_id);
  return v_id;
end $$;
revoke all on function public.publish_company_news(uuid,text,text,text,text,timestamptz,timestamptz,boolean,text,text,text,text) from public,anon;
grant execute on function public.publish_company_news(uuid,text,text,text,text,timestamptz,timestamptz,boolean,text,text,text,text) to authenticated;
commit;
