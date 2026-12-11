-- Edit the installed routine so a deployment retains its payment proof checks
-- and any other changes that are newer than the earlier routine migrations.
do $migration$
declare
  definition text := pg_get_functiondef('public.approve_payment(uuid)'::regprocedure);
  old_notice constant text := $notice$|| v_lead.name || ' was approved and the receipt has been sent.'$notice$;
  new_notice constant text := $notice$|| v_lead.name || ' was approved.'$notice$;
  without_old_notice text := replace(definition, old_notice, '');
begin
  if length(definition) - length(without_old_notice) = length(old_notice) then
    execute replace(definition, old_notice, new_notice);
  elsif without_old_notice <> definition
    or length(definition) - length(replace(definition, new_notice, '')) <> length(new_notice) then
    raise exception 'Unexpected payment approval notice. Review the installed routine before applying this migration.';
  end if;
end;
$migration$;
