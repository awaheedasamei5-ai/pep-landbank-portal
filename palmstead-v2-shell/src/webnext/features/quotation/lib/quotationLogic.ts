"use client";

import { catalogEqualSchedule } from './catalogSalesTerms';
import { catalogSalesSize, cashCatalogPrice } from '../../../shared/lib/plotSizeCatalog';
import type { Config, Lead, SalesPlotType } from '../../../types/domain';

// Ported exactly from index.html's computeInstallmentPlan()/
// computeQuotationTotals() (index.html:16586-16613) -- Standard Quotation
// only (Full/Half Plot at list price). Technical Quotation (custom/
// irregular lots priced by area at a dynamic GHS/sqft rate) is a separate,
// much larger geometry-driven feature, deliberately out of scope here.
export const PLAN_MONTHS: Record<PaymentPlanKey, number> = { 'Full Payment': 0, '3 Months': 3, '6 Months': 6, '9 Months': 9, '12 Months': 12 };

// Deposit is, by default, a configurable % of the NET price only (list
// minus discount, interest NOT included) -- confirmed against a real
// index.html test case with non-zero interest on the books
// (index.html:16571-16585's own documented debugging note): GHS 48,000
// list, GHS 3,000 interest (12-month), a 30% default deposit must read
// GHS 14,400 (30% of net) not GHS 15,300 (30% of the GHS 51,000 grand).
// Getting this backwards is the exact bug that test caught once already.
// This constant is now only the LAST-RESORT fallback for a config row that
// somehow has no value at all -- the real, live, staff-editable number is
// `config.defaultDepositPct` (real column default_deposit_pct, added
// 2026-10-31, Quotation Settings' own "Default deposit %" field). Never
// read this constant directly for a real calculation; use
// defaultDepositPctFraction(config) below so a Settings change actually
// takes effect everywhere.
export const QUOTE_DEPOSIT_PCT = 0.3;

// config.defaultDepositPct is stored 0-100 (same convention as
// allocationThresholdPct), this returns the 0-1 fraction every calculation
// below actually multiplies by.
export function defaultDepositPctFraction(config: Config): number {
  const pct = config.defaultDepositPct;
  return pct != null && pct >= 0 ? pct / 100 : QUOTE_DEPOSIT_PCT;
}

// The 3 real deposit-input modes the Quotation calculator UI offers (user
// ask 2026-10-31): 'standard' uses config.defaultDepositPct as-is; 'percent'
// lets staff type any other percent for just this one quotation without
// changing the company-wide default; 'amount' lets staff type a real cash
// figure when the client already knows exactly what they want to pay as
// deposit, and everything else (balance, monthly schedule) is derived from
// grand-total minus that amount instead of from any percent at all.
export type DepositOverride = { mode: 'none'; terms?: { months: number; charge: number } } | { mode: 'percent'; value: number } | { mode: 'amount'; value: number } | null;
export type QuoteDiscountOverride = { mode: 'percent'; value: number } | { mode: 'amount'; value: number } | null;

export function quoteMoney(value: number): string {
  return 'GHS ' + value.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export function extraDiscount(base: number, override: QuoteDiscountOverride): number {
  if (!override) return 0;
  return money(override.mode === 'percent' ? base * override.value / 100 : override.value);
}

export type PaymentPlanKey = 'Full Payment' | '3 Months' | '6 Months' | '9 Months' | '12 Months';

export interface InstallmentScheduleRow {
  month: number;
  opening: number;
  payment: number;
  closing: number;
}

export interface QuotationTotals {
  listTotal: number;
  standardDiscountTotal: number;
  additionalDiscountTotal: number;
  discountTotal: number;
  net: number;
  interestTotal: number;
  grand: number;
  planMonths: number;
  deposit: number;
  balance: number;
  monthlyDue: number;
  schedule: InstallmentScheduleRow[];
  // Which base the deposit above was actually calculated against -- lets
  // a PDF/screen read Deposit % against the right number instead of
  // always assuming net (see technicalQuotationPdf.ts's own comment).
  // computeLeadQuotationTotals doesn't use this toggle at all (a lead's
  // deposit is its own stored depositTarget override, not a % choice),
  // so it's always false there.
  depositIncludesInterest: boolean;
  depositMode: 'percent' | 'amount' | 'none';
  depositPercent: number | null;
}

export function pricingFor(config: Config, plotType: SalesPlotType): { list: number; disc: number; eq: number } {
  const size = catalogSalesSize(plotType);
  if (size) return { list: cashCatalogPrice(size.widthFt === 70 ? '70x70' : '100x100', config), disc: 0, eq: 1 };
  return plotType === 'Half Plot' ? { list: config.halfPrice, disc: config.halfDiscount, eq: 0.5 } : { list: config.fullPrice, disc: config.fullDiscount, eq: 1 };
}

export function interestFor(config: Pick<Config, 'int3' | 'int6' | 'int9' | 'int12'>, plan: PaymentPlanKey): number {
  const table: Record<PaymentPlanKey, number> = { 'Full Payment': 0, '3 Months': config.int3, '6 Months': config.int6, '9 Months': config.int9, '12 Months': config.int12 };
  return table[plan] ?? 0;
}

// depositIncludesInterest defaults to false (the original, already-tested
// behavior -- see QUOTE_DEPOSIT_PCT's own comment above: deposit is 30%
// of net only). Standard and Technical Quotation both now let the client
// choose true instead -- deposit as 30% of the net+interest grand.
function computeInstallmentPlan(net: number, interestTotal: number, planMonths: number, depositPct: number, depositIncludesInterest = false, depositAmountOverride: number | null = null): { grand: number; deposit: number; balance: number; monthlyDue: number; schedule: InstallmentScheduleRow[] } {
  const grand = money(net + interestTotal);
  let deposit = 0;
  let balance = grand;
  let monthlyDue = 0;
  const schedule: InstallmentScheduleRow[] = [];
  if (planMonths && grand > 0) {
    // A real typed-in cash amount always wins over any percent -- that's
    // the whole point of the "deposit amount" mode (user ask 2026-10-31):
    // the client already told us the number, don't re-derive it from %.
    // Reject an impossible amount. The UI must explain it before export;
    // the calculation itself must never silently change what was typed.
    if (depositAmountOverride != null && (!Number.isFinite(depositAmountOverride) || depositAmountOverride < 0 || depositAmountOverride > grand)) {
      throw new RangeError('Deposit amount must be between zero and the quotation total.');
    }
    deposit = depositAmountOverride != null ? money(depositAmountOverride) : money((depositIncludesInterest ? grand : net) * depositPct);
    balance = money(grand - deposit);
    monthlyDue = money(balance / planMonths);
    let opening = balance;
    for (let m = 1; m <= planMonths; m++) {
      const payment = m === planMonths ? opening : Math.min(opening, monthlyDue);
      const closing = Math.max(0, money(opening - payment));
      schedule.push({ month: m, opening, payment, closing });
      opening = closing;
    }
  }
  return { grand, deposit, balance, monthlyDue, schedule };
}

// Reuse the catalog schedule so zero-deposit quotes use the same per-pesewa
// distribution: installments differ by at most one pesewa.
function computeNoDepositPlan(net: number, charge: number, months: number) {
  if (!Number.isSafeInteger(months) || months < 1 || months > 36) throw new RangeError('Enter a term from 1 to 36 months.');
  const grand = money(net + money(charge));
  if (!Number.isSafeInteger(Math.round(grand * 100)) || Math.round(grand * 100) < months || charge < 0) {
    throw new RangeError('Choose a positive quotation total with at least one pesewa per installment.');
  }
  const schedule = catalogEqualSchedule(grand, 0, months);
  return { grand, deposit: 0, balance: grand, monthlyDue: schedule[0].payment, schedule };
}

export function readNoDepositTerms(months: string, charge: string) {
  if (!/^[1-9]\d?$/.test(months) || Number(months) > 36) throw new RangeError('Enter a term from 1 to 36 months.');
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(charge.trim())) throw new RangeError('Enter the agreed total extended payment charge (or 0).');
  return { months: Number(months), charge: Number(charge) };
}

export function computeQuotationTotals(config: Config, plotType: SalesPlotType, noPlots: number, plan: PaymentPlanKey, depositIncludesInterest = false, depositOverride: DepositOverride = null, discountOverride: QuoteDiscountOverride = null): QuotationTotals {
  if (catalogSalesSize(plotType) && (plan !== 'Full Payment' || !Number.isSafeInteger(noPlots) || noPlots < 1)) {
    throw new Error('Use the quotation builder for agreed installments and whole-plot quantities.');
  }
  const p = pricingFor(config, plotType);
  // noPlots is a full-plot-equivalent count (0.5 = one Half Plot), matching
  // previewGrandTotal/computeLeadQuotationTotals below -- see
  // pipelineLogic.ts's previewGrandTotal for the real production bug this
  // fixed. qty is how many of the selected type's own units that is,
  // needed only to scale that type's own list price/discount.
  const eq = noPlots || 1;
  const qty = eq / p.eq;
  const listTotal = p.list * qty;
  const standardDiscountTotal = p.disc * qty;
  const discountBase = Math.max(listTotal - standardDiscountTotal, 0);
  const additionalDiscountTotal = extraDiscount(discountBase, discountOverride);
  if (!Number.isFinite(additionalDiscountTotal) || additionalDiscountTotal < 0 || additionalDiscountTotal > discountBase) {
    throw new RangeError('Additional discount exceeds the price after the company discount.');
  }
  const discountTotal = money(standardDiscountTotal + additionalDiscountTotal);
  const net = money(discountBase - additionalDiscountTotal);
  const terms = plan !== 'Full Payment' && depositOverride?.mode === 'none' ? depositOverride.terms : undefined;
  const interestTotal = terms?.charge ?? interestFor(config, plan) * eq;
  const planMonths = terms?.months ?? (PLAN_MONTHS[plan] ?? 0);
  // 'percent' mode overrides just this one quotation's %, clamped to a
  // sane 0-100 range; 'amount' mode bypasses % entirely (see
  // computeInstallmentPlan's own comment). Neither mode touches
  // config.defaultDepositPct itself -- that only changes via Settings.
  const depositPct = depositOverride?.mode === 'percent' ? Math.max(0, Math.min(100, depositOverride.value)) / 100 : defaultDepositPctFraction(config);
  const depositAmountOverride = depositOverride?.mode === 'amount' ? depositOverride.value : null;
  const noDeposit = plan !== 'Full Payment' && depositOverride?.mode === 'none';
  const ip = noDeposit ? computeNoDepositPlan(net, interestTotal, planMonths) : computeInstallmentPlan(net, interestTotal, planMonths, depositPct, depositIncludesInterest, depositAmountOverride);
  return { listTotal, standardDiscountTotal, additionalDiscountTotal, discountTotal, net, interestTotal: noDeposit ? money(interestTotal) : interestTotal, grand: ip.grand, planMonths, deposit: ip.deposit, balance: ip.balance, monthlyDue: ip.monthlyDue, schedule: ip.schedule, depositIncludesInterest: noDeposit ? false : depositIncludesInterest, depositMode: noDeposit ? 'none' : depositOverride?.mode === 'amount' ? 'amount' : 'percent', depositPercent: noDeposit || depositOverride?.mode === 'amount' ? null : depositOverride?.mode === 'percent' ? depositOverride.value : defaultDepositPctFraction(config) * 100 };
}

// Ported from index.html's computeLead()+computeLeadQuotationTotals()
// (index.html:2860-2864, 17077-17095) -- used by the Contract of Sale PDF.
// Unlike the plain calculator above, a real lead can carry manager-set
// overrides on top of standard pricing: a custom unitPrice, an explicit
// discount, a stored netTotal/grandTotal (set once when the deal was
// negotiated and not necessarily equal to today's config-driven price),
// and a depositTarget that need not be exactly 30% of net. Every override
// is respected when present; only a field actually left blank falls back
// to the same standard-pricing math computeQuotationTotals() uses.
export function computeLeadQuotationTotals(config: Config, lead: Lead): QuotationTotals {
  const p = pricingFor(config, lead.plotType);
  if (catalogSalesSize(lead.plotType)) {
    if (!Number.isSafeInteger(lead.noPlots) || lead.noPlots < 1) throw new Error('Verify the whole-plot quantity.');
    const listTotal = money((lead.unitPrice || p.list) * lead.noPlots);
    const disc = lead.discount ?? 0;
    const net = lead.netTotal ?? money(listTotal - disc);
    const planMonths = PLAN_MONTHS[lead.paymentPlan];
    const grand = lead.grandTotal ?? (planMonths === 0 ? net : NaN);
    const interestTotal = money(grand - net);
    if (!Number.isFinite(grand) || grand <= 0 || !Number.isFinite(net) || net < 0 || interestTotal < 0 || planMonths == null) {
      throw new Error('Verify the saved commercial plot pricing and payment terms.');
    }
    const depositPct = defaultDepositPctFraction(config);
    const details = computeInstallmentPlan(net, interestTotal, planMonths, depositPct, false, lead.depositTarget ?? null);
    if (planMonths) {
      details.schedule = catalogEqualSchedule(details.grand, details.deposit, planMonths);
      details.monthlyDue = details.schedule[0].payment;
    }
    return { listTotal, standardDiscountTotal: 0, additionalDiscountTotal: disc, discountTotal: disc, net, interestTotal, ...details, planMonths, depositIncludesInterest: false, depositMode: lead.depositTarget != null ? 'amount' : 'percent', depositPercent: lead.depositTarget != null ? null : depositPct * 100 };
  }
  // lead.noPlots is a full-plot-equivalent count -- see
  // previewGrandTotal's own comment (pipelineLogic.ts) for why.
  const eq = lead.noPlots || 1;
  const qty = eq / p.eq;
  const gross = (lead.unitPrice || p.list) * qty;
  const disc = lead.discount != null ? lead.discount : p.disc * qty;
  const computedNet = Math.max(gross - disc, 0);
  const interestTotal = interestFor(config, lead.paymentPlan) * eq;

  const net = lead.netTotal != null ? lead.netTotal : computedNet;
  const grand = lead.grandTotal != null ? lead.grandTotal : net + interestTotal;
  const planMonths = PLAN_MONTHS[lead.paymentPlan] ?? 0;
  const target = lead.depositTarget != null ? lead.depositTarget : Math.round(net * defaultDepositPctFraction(config));

  let deposit = 0;
  let balance = grand;
  let monthlyDue = 0;
  const schedule: InstallmentScheduleRow[] = [];
  if (planMonths && grand > 0) {
    deposit = Math.min(Math.max(target, 0), grand);
    balance = grand - deposit;
    monthlyDue = Math.round(balance / planMonths);
    let opening = balance;
    for (let m = 1; m <= planMonths; m++) {
      const payment = m === planMonths ? opening : monthlyDue;
      const closing = Math.max(0, Math.round((opening - payment) * 100) / 100);
      schedule.push({ month: m, opening, payment, closing });
      opening = closing;
    }
  }
  return { listTotal: gross, standardDiscountTotal: disc, additionalDiscountTotal: 0, discountTotal: disc, net, interestTotal, grand, planMonths, deposit, balance, monthlyDue, schedule, depositIncludesInterest: false, depositMode: lead.depositTarget != null ? 'amount' : 'percent', depositPercent: lead.depositTarget != null ? null : defaultDepositPctFraction(config) * 100 };
}

// ---- Technical Quotation: geometry-driven pricing -----------------------
// Ported from index.html's techBaseAreaSqft()/techHalfAreaSqft()/
// techPricePerSqft()/techCustomLotArea()/computeTechnicalQuotationTotals()
// (index.html:2682-2689, 16623-16640) -- pricing is driven purely by
// combined area (standard plots at their configured baseline size, plus
// any custom/irregular lots via rectangular or trapezoidal formulas)
// times one dynamic GHS/sqft rate, always derived from config.fullPrice /
// baseline area -- never a hardcoded rate. Interest scales the same way
// Standard Quotation's does (a flat per-full-plot-equivalent figure),
// using area/baseArea as the continuous "plot equivalent" in place of a
// discrete plot count, since a custom lot has no natural plot count.
export type TechLotShape = 'rectangular' | 'trapezoidal';

export interface TechLot {
  shape: TechLotShape;
  len: number | '';
  wid: number | '';
  a: number | '';
  b: number | '';
  h: number | '';
}

export function techBaseAreaSqft(config: Config): number {
  return config.techFullPlotLengthFt * config.techFullPlotWidthFt;
}

export function techHalfAreaSqft(config: Config): number {
  return config.techHalfPlotLengthFt * config.techHalfPlotWidthFt;
}

export function techPricePerSqft(config: Config): number {
  const a = techBaseAreaSqft(config);
  return a > 0 ? config.fullPrice / a : 0;
}

export function techCustomLotArea(lot: TechLot): number {
  if (!lot) return 0;
  if (lot.shape === 'trapezoidal') return Math.max(0, (((Number(lot.a) || 0) + (Number(lot.b) || 0)) / 2) * (Number(lot.h) || 0));
  return Math.max(0, (Number(lot.len) || 0) * (Number(lot.wid) || 0));
}

export interface TechnicalQuotationTotals {
  rate: number;
  fullCount: number;
  halfCount: number;
  fullArea: number;
  halfArea: number;
  customLots: TechLot[];
  customAreas: number[];
  customArea: number;
  totalArea: number;
  gross: number;
  discountTotal: number;
  net: number;
  interestTotal: number;
  grand: number;
  planMonths: number;
  deposit: number;
  balance: number;
  monthlyDue: number;
  schedule: InstallmentScheduleRow[];
  depositIncludesInterest: boolean;
  depositMode: 'percent' | 'amount' | 'none';
  depositPercent: number | null;
}

export function computeTechnicalQuotationTotals(config: Config, fullCount: number, halfCount: number, customLots: TechLot[], plan: PaymentPlanKey, depositPctOverride: number | null, depositIncludesInterest = false, depositOverride: DepositOverride = null, discountOverride: QuoteDiscountOverride = null): TechnicalQuotationTotals {
  const rate = techPricePerSqft(config);
  const baseArea = techBaseAreaSqft(config);
  const fullArea = baseArea * fullCount;
  const halfArea = techHalfAreaSqft(config) * halfCount;
  const customAreas = customLots.map(techCustomLotArea);
  const customArea = customAreas.reduce((s, a) => s + a, 0);
  const totalArea = fullArea + halfArea + customArea;
  const gross = money(totalArea * rate);
  const discountTotal = extraDiscount(gross, discountOverride);
  if (!Number.isFinite(discountTotal) || discountTotal < 0 || discountTotal > gross) {
    throw new RangeError('Discount exceeds the area price.');
  }
  const net = money(gross - discountTotal);
  const eq = baseArea > 0 ? totalArea / baseArea : 0;
  const terms = plan !== 'Full Payment' && depositOverride?.mode === 'none' ? depositOverride.terms : undefined;
  const interestTotal = terms?.charge ?? Math.round(interestFor(config, plan) * eq);
  const planMonths = terms?.months ?? (PLAN_MONTHS[plan] ?? 0);
  const depositPct = depositOverride?.mode === 'percent' ? depositOverride.value / 100 : depositPctOverride != null ? Math.max(0, Math.min(100, depositPctOverride)) / 100 : defaultDepositPctFraction(config);
  const noDeposit = plan !== 'Full Payment' && depositOverride?.mode === 'none';
  const ip = noDeposit ? computeNoDepositPlan(net, interestTotal, planMonths) : computeInstallmentPlan(net, interestTotal, planMonths, depositPct, depositIncludesInterest, depositOverride?.mode === 'amount' ? depositOverride.value : null);
  return { rate, fullCount, halfCount, fullArea, halfArea, customLots, customAreas, customArea, totalArea, gross, discountTotal, net, interestTotal: noDeposit ? money(interestTotal) : interestTotal, grand: ip.grand, planMonths, deposit: ip.deposit, balance: ip.balance, monthlyDue: ip.monthlyDue, schedule: ip.schedule, depositIncludesInterest: noDeposit ? false : depositIncludesInterest, depositMode: noDeposit ? 'none' : depositOverride?.mode === 'amount' ? 'amount' : 'percent', depositPercent: noDeposit || depositOverride?.mode === 'amount' ? null : depositPct * 100 };
}

