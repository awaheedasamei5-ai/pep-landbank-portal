import { CASH_PLOT_SIZES, type CashPlotSize } from '../../../shared/lib/plotSizeCatalog.ts';

export function catalogVisitInterest(size: CashPlotSize, quantity: string) {
  const count = Number(quantity);
  if (!/^\d+$/.test(quantity) || !Number.isSafeInteger(count) || count < 1) return null;
  const { label } = CASH_PLOT_SIZES[size];
  return { quantity: count, plot: `${count} ${count === 1 ? 'plot' : 'plots'} · ${label}` };
}

/** Exact matcher for the catalog labels this booking form writes. Free text stays legacy. */
export function parseCatalogVisitInterest(plot: string | null) {
  if (!plot) return null;
  const match = /^(\d+) plots? · (.+)$/.exec(plot);
  if (!match) return null;
  for (const size of ['70x70', '100x100'] as const) {
    const checked = catalogVisitInterest(size, match[1]);
    if (checked?.plot === plot) return { plotType: CASH_PLOT_SIZES[size].label, noPlots: checked.quantity };
  }
  return null;
}

export function isCatalogVisitInterest(plot: string | null) { return !!parseCatalogVisitInterest(plot); }

export function catalogDraftFromVisit(visit: { plot: string | null; site: string }) {
  const size = parseCatalogVisitInterest(visit.plot);
  const estate = visit.site === 'Nova Royal Enclave' ? 'nova-royal' : visit.site === 'Royal Palm Enclave, Tsopoli' ? 'royal-palm' : null;
  if (!size || !estate) return null;
  return { ...size, salesEstateKey: estate, paymentPlan: 'Full Payment' as const };
}
