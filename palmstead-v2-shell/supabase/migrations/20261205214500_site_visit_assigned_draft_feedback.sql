-- Read-only operational reference for the author of an unarchived private
-- report. This deliberately does not alter report JSON, archive/PDF/leave
-- evidence, booking status, or permissions on client Experience tables.
create function public.site_visit_redact_draft_feedback(p_text text,p_identities text[])
returns text language plpgsql immutable set search_path='' as $$
declare
  body text := left(btrim(regexp_replace(coalesce(p_text,''),'[[:space:]]+',' ','g')),2000);
  identity text; rest text; rendered text; located integer;
  replacement constant text := '[private detail removed]';
begin
  if body='' then return null; end if;
  -- Literal, case-insensitive matching avoids interpreting names as regex.
  -- Scan the unmodified suffix so the replacement itself cannot be matched.
  for identity in
    select cleaned from (
      select distinct btrim(regexp_replace(val,'[[:space:]]+',' ','g')) as cleaned
        from unnest(p_identities) val where length(btrim(val)) between 2 and 250
    ) names order by length(cleaned) desc,cleaned
  loop
    rest:=body;
    rendered:='';
    loop
      located:=strpos(lower(rest),lower(identity));
      exit when located=0;
      rendered:=rendered || left(rest,located-1) || replacement;
      rest:=substr(rest,located+length(identity));
    end loop;
    body:=rendered || rest;
  end loop;
  body:=regexp_replace(body,'(https?://|www\.)[^[:space:]]+',replacement,'gi');
  body:=regexp_replace(body,'[^[:space:]<>@]+@[^[:space:]<>@]+',replacement,'g');
  body:=regexp_replace(body,'[+]?[()]?[[:digit:]][[:digit:](). -]{5,}[[:digit:]]',replacement,'g');
  -- Keep a scan margin beyond the display limit before dropping the rest.
  return nullif(left(body,600),'');
end;
$$;
revoke all on function public.site_visit_redact_draft_feedback(text,text[]) from public,anon,authenticated;

create function public.site_visit_get_assigned_draft_feedback(p_duty_id uuid)
returns table(response_number integer,overall_rating integer,relationship_rating integer,journey_rating text,
  site_description_rating text,handling_feedback text,improvement_suggestions text,site_feedback text)
language plpgsql stable security definer set search_path='' as $$
declare
  chosen public.site_visit_manager_duties%rowtype;
  confirmed_bookings uuid[];
begin
  select d.* into chosen
    from public.site_visit_manager_duties d
    join public.profiles p on p.id=d.manager_id and p.active
    join public.site_visit_duty_managers m on m.profile_id=p.id and m.active
    where d.id=p_duty_id and d.manager_id=auth.uid() and d.status in ('submitted','completed')
      and not exists(select 1 from public.site_visit_assigned_private_reports r
        where r.duty_id=d.id and (r.archive_id is not null or r.author_id<>p.id));
  if not found then raise exception 'Only the assigned author can view feedback for an open closeout.' using errcode='42501'; end if;
  -- Manual day/site labels do not establish booking confirmation for an
  -- individual response. Use only the established automatic slot cohort.
  if chosen.assignment_source<>'automatic' then
    raise exception 'Individual feedback is available only for an outing with confirmed booking links.' using errcode='23514';
  end if;
  select c.booking_ids into confirmed_bookings from public.site_visit_assigned_report_cohort(p_duty_id) c;
  if confirmed_bookings is null then
    raise exception 'The exact confirmed outing could not be verified.' using errcode='23514';
  end if;

  return query
  select row_number() over(order by v.id)::integer,
    case when answer.overall_rating between 1 and 5 then answer.overall_rating end,
    case when answer.relationship_rating between 1 and 5 then answer.relationship_rating end,
    case when answer.journey_rating in ('Excellent — smooth and comfortable','Good','Average','Poor — had issues') then answer.journey_rating end,
    case when answer.site_description_rating in ('Exceeded expectations','Met expectations','Below expectations') then answer.site_description_rating end,
    public.site_visit_redact_draft_feedback(answer.handling_feedback,answer.private_identities),
    public.site_visit_redact_draft_feedback(answer.improvement_suggestions,answer.private_identities),
    public.site_visit_redact_draft_feedback(answer.below_expectation_reason,answer.private_identities)
  from public.site_visits v
  join lateral (
    select s.overall_rating,s.relationship_rating,s.journey_rating,s.site_description_rating,
      s.handling_feedback,s.improvement_suggestions,s.below_expectation_reason,
      array[s.full_name,s.phone,i.client_name,i.client_contact] as private_identities
    from public.site_visit_experience_invites i
    join public.site_visit_experience_submissions s on s.invite_id=i.id
    where i.site_visit_id=v.id
    order by s.created_at desc nulls last,s.id desc
    limit 1
  ) answer on true
  where v.id=any(confirmed_bookings) and v.attended is true
  order by v.id;
end;
$$;
revoke all on function public.site_visit_get_assigned_draft_feedback(uuid) from public,anon;
grant execute on function public.site_visit_get_assigned_draft_feedback(uuid) to authenticated;
