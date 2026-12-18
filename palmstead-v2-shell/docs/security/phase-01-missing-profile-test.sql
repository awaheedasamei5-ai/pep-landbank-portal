-- Run inside candidate rollback transaction, before ROLLBACK.
SET LOCAL ROLE authenticated;
DO $test$
DECLARE f text; u uuid := gen_random_uuid(); n int := 0;
BEGIN
  PERFORM set_config('request.jwt.claim.sub',u::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
  IF public.my_role() IS NOT NULL THEN RAISE EXCEPTION 'Synthetic identity unexpectedly exists'; END IF;
  FOREACH f IN ARRAY ARRAY['select public.approve_outbound_sms_draft($1,''synthetic'')','select public.dismiss_outbound_sms_draft($1)','select public.mark_outbound_sms_draft_sent($1)','select public.clear_referral($1,0)'] LOOP
    BEGIN
      EXECUTE f USING gen_random_uuid();
      RAISE EXCEPTION 'Unauthorized call succeeded: %',f;
    EXCEPTION WHEN insufficient_privilege THEN n:=n+1;
    WHEN raise_exception THEN
      IF f LIKE '%clear_referral%' AND SQLERRM='Not authorized to clear referrals' THEN n:=n+1; ELSE RAISE; END IF;
    END;
  END LOOP;
  IF n<>4 THEN RAISE EXCEPTION 'Expected four denials'; END IF;
END $test$;
RESET ROLE;
SELECT 'four missing-profile RPC calls denied' AS result;
