begin;

-- Quotation only: two managed prices. Existing defaults, grants and policies are unchanged.
alter table public.app_config
  add column plot_price_70x70 numeric not null default 33600
    check (plot_price_70x70 between 0.01 and 999999999.99 and plot_price_70x70 = round(plot_price_70x70,2)),
  add column plot_price_100x100 numeric not null default 69000
    check (plot_price_100x100 between 0.01 and 999999999.99 and plot_price_100x100 = round(plot_price_100x100,2));

commit;
