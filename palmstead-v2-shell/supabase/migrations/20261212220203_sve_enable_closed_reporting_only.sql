-- Activate display and finalization of qualifying closed periods only.
-- Do not change intake, recipient verification, providers, or scheduling.
begin;
do $$
begin
  update sve_sales_private.intake_config
  set meter_visible=true,meter_publication=true
  where singleton and not enabled and not verify_recipients;
  if not found then
    raise exception 'Expected disabled intake/recipient verification before reporting-only activation';
  end if;
end $$;
commit;
