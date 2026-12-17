-- Candidate patch; run only in an isolated database before release.
-- Preserve existing business logic and abort on unexpected source drift.
BEGIN;
DO $patch$
DECLARE
  signature text;
  old_guard text;
  new_guard text;
  definition text;
  target regprocedure;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.approve_outbound_sms_draft(uuid,text)',
    'public.dismiss_outbound_sms_draft(uuid)',
    'public.mark_outbound_sms_draft_sent(uuid)',
    'public.clear_referral(uuid,numeric)'
  ] LOOP
    target := to_regprocedure(signature);
    IF target IS NULL THEN RAISE EXCEPTION 'Missing function: %', signature; END IF;
    definition := pg_get_functiondef(target);
    IF signature = 'public.clear_referral(uuid,numeric)' THEN
      old_guard := 'if my_role() <> ''manager'' and my_key() not in (''elias'',''emmanuel'',''elizabeth'') then';
      new_guard := 'if auth.uid() is null or (public.my_role() is distinct from ''manager'' and coalesce(public.my_key() in (''elias'',''emmanuel'',''elizabeth''), false) is not true) then';
    ELSE
      old_guard := 'if public.my_role() <> ''manager'' then';
      new_guard := 'if auth.uid() is null or public.my_role() is distinct from ''manager'' then';
    END IF;
    IF strpos(definition, old_guard) = 0 OR
       (length(definition)-length(replace(definition,old_guard,''))) <> length(old_guard) THEN
      RAISE EXCEPTION 'Unexpected authorization guard: %', signature;
    END IF;
    EXECUTE replace(definition, old_guard, new_guard);
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', signature);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', signature);
    IF has_function_privilege('anon',target,'EXECUTE') THEN
      RAISE EXCEPTION 'Anonymous execution remains: %', signature;
    END IF;
  END LOOP;
END
$patch$;
COMMIT;
