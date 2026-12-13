-- The authenticated review tests have confirmed synthetic request 7 on P7.
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
do $$
begin
  perform public.edit_allocated_plot('30000000-0000-4000-8000-000000000007','P14');
  raise exception 'Direct reassignment cannot reuse the signed authorization';
exception when check_violation then
  if position('requires a new signed authorization' in sqlerrm)=0 then raise; end if;
end $$;
reset role;

do $$
begin
  begin
    update public.allocation_requests set plot_number='P14' where id='30000000-0000-4000-8000-000000000007';
    raise exception 'The protected plot change must also fail through an owner-executed write';
  exception when check_violation then
    if position('requires a new signed authorization' in sqlerrm)=0 then raise; end if;
  end;
  if not exists (
    select 1 from public.allocation_requests where id='30000000-0000-4000-8000-000000000007'
      and status='Allocated' and plot_number='P7'
      and auth_doc_photo_path='fixture-owner/30000000-0000-4000-8000-000000000007.jpg'
  ) or not exists (select 1 from public.plots where plot_number='P7' and status='Allocated')
    or not exists (select 1 from public.plots where plot_number='P14' and status='Available') then
    raise exception 'Rejected reassignment must preserve the signed allocation and both inventory states';
  end if;
end $$;

update storage.objects set metadata=jsonb_build_object('eTag', '"fixture-photo-fingerprint"')
where bucket_id='allocation-auth-docs' and name='fixture-owner/30000000-0000-4000-8000-000000000007.jpg';

set local role authenticated;
do $$
declare
  request_id constant uuid := '30000000-0000-4000-8000-000000000007';
  retired_photo constant text := 'fixture-owner/' || request_id || '.jpg';
  duplicate_photo constant text := 'fixture-manager/' || request_id || '-40000000-0000-4000-8000-000000000018.jpg';
  replacement_photo constant text := 'fixture-manager/' || request_id || '-40000000-0000-4000-8000-000000000019.jpg';
  review_id uuid;
begin
  if (public.revert_allocation(request_id)->>'ok')::boolean is distinct from true then
    raise exception 'Management must be able to start a fresh sign-off by undoing the old allocation';
  end if;
  if not exists (select 1 from public.allocation_requests
    where id=request_id and status='Pending' and plot_number is null and auth_doc_photo_path is null) then
    raise exception 'Undo must reopen the allocation without the old plot or photo';
  end if;

  update public.allocation_requests set status='Awaiting Authorization', suggested_plots='P14'
  where id=request_id returning authorization_review_id into strict review_id;
  update public.allocation_requests set auth_doc_photo_path=retired_photo where id=request_id;
  begin
    perform public.confirm_current_allocation_review(request_id,'P14',null,review_id,retired_photo);
    raise exception 'The replacement plot must reject a photo signed for the old plot';
  exception when check_violation then
    if position('Attach a new signed authorization photo' in sqlerrm)=0 then raise; end if;
  end;

  insert into storage.objects values ('allocation-auth-docs', duplicate_photo, jsonb_build_object('eTag', 'fixture-photo-fingerprint'));
  update public.allocation_requests set auth_doc_photo_path=duplicate_photo where id=request_id;
  begin
    perform public.confirm_current_allocation_review(request_id,'P14',null,review_id,duplicate_photo);
    raise exception 'A renamed copy of the retired photo must still be refused';
  exception when check_violation then
    if position('photo matches a retired authorization' in sqlerrm)=0 then raise; end if;
  end;

  insert into storage.objects values ('allocation-auth-docs', replacement_photo, jsonb_build_object('eTag', 'new-photo-fingerprint'));
  update public.allocation_requests set auth_doc_photo_path=replacement_photo where id=request_id;
  if (public.confirm_current_allocation_review(request_id,'P14',null,review_id,replacement_photo)->>'ok')::boolean
      is distinct from true then
    raise exception 'A fresh signed authorization must allow confirmation of the new plot';
  end if;
end $$;
reset role;

do $$
begin
  if not exists (select 1 from public.plots where plot_number='P7' and status='Available')
     or not exists (select 1 from public.plots where plot_number='P14' and status='Allocated')
     or not exists (
       select 1 from app_allocation_private.retired_authorizations a
       join storage.objects o on o.bucket_id='allocation-auth-docs' and o.name=a.photo_path
       where a.allocation_id='30000000-0000-4000-8000-000000000007' and a.plot_number='P7'
         and a.retirement_reason='allocation_reversed'
     ) then
    raise exception 'Confirmation must assign the new plot and preserve the original evidence privately';
  end if;
end $$;
