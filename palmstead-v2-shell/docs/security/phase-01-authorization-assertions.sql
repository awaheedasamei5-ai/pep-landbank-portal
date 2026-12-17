-- Read-only regression assertions. Run after applying candidate in isolation.
DO $test$
DECLARE
  signature text;
  target regprocedure;
  definition text;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.approve_outbound_sms_draft(uuid,text)',
    'public.dismiss_outbound_sms_draft(uuid)',
    'public.mark_outbound_sms_draft_sent(uuid)',
    'public.clear_referral(uuid,numeric)'
  ] LOOP
    target := to_regprocedure(signature);
    IF target IS NULL THEN RAISE EXCEPTION 'Missing %', signature; END IF;
    IF has_function_privilege('anon',target,'EXECUTE') THEN
      RAISE EXCEPTION 'Anonymous access: %', signature;
    END IF;
    IF NOT has_function_privilege('authenticated',target,'EXECUTE') THEN
      RAISE EXCEPTION 'Authenticated grant missing: %', signature;
    END IF;
    definition := pg_get_functiondef(target);
    IF strpos(definition,'auth.uid() is null') = 0 OR
       strpos(definition,'public.my_role() is distinct from') = 0 THEN
      RAISE EXCEPTION 'Fail-closed guard missing: %', signature;
    END IF;
  END LOOP;
END
$test$;
-- Predicate truth-table regression: missing role must never authorize.
DO $test$
BEGIN
  IF (NULL::text IS DISTINCT FROM 'manager') IS NOT TRUE THEN
    RAISE EXCEPTION 'NULL role not rejected';
  END IF;
  IF ('manager' IS DISTINCT FROM 'manager') IS NOT FALSE THEN
    RAISE EXCEPTION 'Manager incorrectly rejected';
  END IF;
  IF ('agent' IS DISTINCT FROM 'manager') IS NOT TRUE THEN
    RAISE EXCEPTION 'Agent not rejected';
  END IF;
  IF (NULL::text IS DISTINCT FROM 'manager' AND
      coalesce(NULL::text in ('elias','emmanuel','elizabeth'),false) IS NOT TRUE) IS NOT TRUE THEN
    RAISE EXCEPTION 'Missing delegated identity not rejected';
  END IF;
END
$test$;
-- These assertions do not replace synthetic end-to-end RPC tests.
