"use client";

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Download, UserPlus } from 'lucide-react';
import { CASH_PLOT_SIZES, isCashPlotSize, type CashPlotSize } from '../../../shared/lib/plotSizeCatalog';
import { Link, useNavigate } from 'react-router';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { useDownloadQuotationPdf } from '../hooks/useQuotationPdf';
import { computeQuotationTotals, defaultDepositPctFraction, readNoDepositTerms, pricingFor, quoteMoney, type DepositOverride, type QuoteDiscountOverride, type PaymentPlanKey } from '../lib/quotationLogic';
import { saveQuotationLeadDraft } from '../lib/quotationLeadDraft';
import type { PlotType } from '../../../types/domain';
import { MixedQuotationScreen } from './MixedQuotationScreen';
import type { QuoteClientInput } from '../lib/mixedQuotation';
import { QuotationAppTabs, type QuotationAppTab } from './QuotationAppTabs';
import { TemplateSettingsTab } from './TemplateSettingsTab';
import { PricingQuotationSettingsTab } from './PricingQuotationSettingsTab';
import styles from './QuotationScreen.module.css';

type QuotePlotChoice = PlotType | CashPlotSize;
const PLOT_TYPES: readonly { value: QuotePlotChoice; label: string }[] = [
  { value: 'Half Plot', label: '50 × 70 ft' },
  { value: '70x70', label: CASH_PLOT_SIZES['70x70'].label },
  { value: 'Full Plot', label: '70 × 100 ft' },
  { value: '100x100', label: CASH_PLOT_SIZES['100x100'].label },
];
const PLANS: PaymentPlanKey[] = ['Full Payment', '3 Months', '6 Months', '9 Months', '12 Months'];

// Standard Quotation calculator only -- port of computeQuotationTotals()
// (index.html:16603-16614). Technical Quotation (custom/irregular lots by
// area) and actually generating a client-facing PDF (index.html's
// buildQuotationPDF, a long branded document template) are both
// deliberately out of scope -- this shows the live breakdown on screen,
// the number every quotation flavor and both PDF templates are ultimately
// built from. Open to any signed-in staff member (real config.get() RLS
// is `auth.uid() IS NOT NULL`, not manager-gated), matching how
// index.html's Quotation tile has no role restriction either.
export function QuotationScreen() {
  const navigate = useNavigate();
  const isManager = useSessionStore((s) => s.profile?.role === 'manager');
  const { data: config, isLoading } = useConfig();
  const [activeTab, setActiveTab] = useState<QuotationAppTab>('calculator');
  const [plotChoice, setPlotChoice] = useState<QuotePlotChoice>('Full Plot');
  const catalogSize = isCashPlotSize(plotChoice) ? plotChoice : undefined;
  const plotType = plotChoice === 'Half Plot' ? 'Half Plot' : 'Full Plot';
  // noPlots is a full-plot-equivalent count -- 0.5 is one standard Half
  // Plot (see computeQuotationTotals's own comment), so switching plot
  // type re-defaults it to the standard single-unit value unless the
  // staff member has already typed their own number.
  const [noPlots, setNoPlots] = useState(1);
  const [noPlotsTouched, setNoPlotsTouched] = useState(false);
  const [plan, setPlan] = useState<PaymentPlanKey>('12 Months');
  // Same real client-preference toggle Technical Quotation has: deposit
  // as 30% of net alone (standard, unchanged default) or of net+interest
  // together. See computeInstallmentPlan's own comment in quotationLogic.ts.
  const [depositIncludesInterest, setDepositIncludesInterest] = useState(false);
  // Real user ask (2026-10-31): the deposit doesn't have to be the
  // company's standard %, configured in Quotation Settings -- a client
  // may already know a different % or a real cash figure they want to pay.
  // 'standard' always reflects whatever Settings currently says (so a
  // later Settings change is picked up live, not frozen at page-load);
  // 'percent'/'amount' are this-quotation-only overrides, typed as a
  // string so the field can be legitimately empty mid-edit.
  const [depositMode, setDepositMode] = useState<'standard' | 'percent' | 'amount' | 'none'>('standard');
  const [customNoDepositTerm, setCustomNoDepositTerm] = useState(false);
  const [customMonths, setCustomMonths] = useState('');
  const [customCharge, setCustomCharge] = useState('');
  const [depositPercentInput, setDepositPercentInput] = useState('');
  const [depositAmountInput, setDepositAmountInput] = useState('');
  const [discountMode, setDiscountMode] = useState<'none' | 'amount' | 'percent'>('none');
  const [discountInput, setDiscountInput] = useState('');
  const [client, setClient] = useState<QuoteClientInput>({name: '', contact: '', address: '', email: ''});
  const { name: clientName, contact: clientContact, address: clientAddress, email: clientEmail } = client;
  const downloadPdf = useDownloadQuotationPdf();

  useEffect(() => {
    if (noPlotsTouched) return;
    setNoPlots(plotType === 'Half Plot' ? 0.5 : 1);
  }, [plotType, noPlotsTouched]);

  const baseTotals = config ? computeQuotationTotals(config, plotType, noPlots, plan) : null;
  const discountBase = baseTotals ? baseTotals.net : 0;
  const discountValue = Number(discountInput);
  const discountError = discountMode === 'none' ? '' :
    !discountInput.trim() ? 'Enter the additional discount.' :
    discountMode === 'amount' && !/^\d+(?:\.\d{1,2})?$/.test(discountInput) ? 'Enter a valid amount with at most two decimal places.' :
    !Number.isFinite(discountValue) || discountValue < 0 || (discountMode === 'percent' ? discountValue > 100 : discountValue > discountBase)
      ? discountMode === 'percent' ? 'Discount percent must be between 0 and 100.' : `Discount cannot exceed ${quoteMoney(discountBase)}.` : '';
  const discountOverride: QuoteDiscountOverride = discountMode === 'none' || discountError ? null : { mode: discountMode, value: discountValue };
  const pricedTotals = config && !discountError ? computeQuotationTotals(config, plotType, noPlots, plan, depositIncludesInterest, null, discountOverride) : null;
  const depositValue = Number(depositMode === 'amount' ? depositAmountInput : depositPercentInput);
  const depositInput = depositMode === 'amount' ? depositAmountInput : depositPercentInput;
  const depositError = plan === 'Full Payment' || depositMode === 'standard' || depositMode === 'none' ? '' :
    !depositInput.trim() ? 'Enter the deposit before generating this quotation.' :
    depositMode === 'amount' && !/^\d+(?:\.\d{1,2})?$/.test(depositInput) ? 'Enter a valid deposit with at most two decimal places.' :
    !Number.isFinite(depositValue) || depositValue < 0 || (depositMode === 'amount' ? depositValue > (pricedTotals?.grand ?? 0) : depositValue > 100)
      ? depositMode === 'amount' ? `Deposit cannot exceed the quotation total of ${quoteMoney(pricedTotals?.grand ?? 0)}.` : 'Deposit percent must be between 0 and 100.' : '';
  let totals: ReturnType<typeof computeQuotationTotals> | null = null;
  let scheduleError = '';
  if (config && !discountError && !depositError) {
    try {
      const depositOverride: DepositOverride = plan === 'Full Payment' || depositMode === 'standard' ? null :
        depositMode === 'none' ? { mode: 'none', terms: customNoDepositTerm ? readNoDepositTerms(customMonths, customCharge) : undefined } :
          { mode: depositMode, value: depositValue };
      totals = computeQuotationTotals(config, plotType, noPlots, plan, depositIncludesInterest, depositOverride, discountOverride);
    } catch (issue) {
      scheduleError = issue instanceof Error ? issue.message : 'Could not calculate this quotation.';
    }
  }
  const reviewedTotals = totals;
  const latestReview = useRef<string | null>(null);
  const reviewKey = activeTab === 'calculator' && !catalogSize && reviewedTotals && config ? JSON.stringify([
    plotType, noPlots, plan, reviewedTotals, client,
    config.techFullPlotLengthFt, config.techFullPlotWidthFt, config.techHalfPlotLengthFt, config.techHalfPlotWidthFt,
    config.quoteCompanyName, config.quoteSiteName, config.quoteDocTypeText, config.quoteFooterAddress,
    config.quoteNotesText, config.quoteLandNoteText, config.quoteAccentColor, config.quoteLogoImage,
  ]) : null;
  useLayoutEffect(() => {
    latestReview.current = reviewKey;
    return () => { latestReview.current = null; };
  }, [reviewKey]);
  const standardPct = config ? Math.round(defaultDepositPctFraction(config) * 1000) / 10 : 30;

  return (
    <div className={styles.wrap}>
      <div className={styles.eyebrow}>Standard Quotation</div>
      <h1 className={styles.title}>Quotation calculator</h1>
      <p className={styles.sub}>Choose a plot size to calculate a quote.</p>
      <p className={styles.sub} style={{ marginTop: -12 }}>
        Custom or irregular plots?{' '}
        <Link to="/dashboard/quotation/technical" style={{ color: 'var(--c-accent)', fontWeight: 700 }}>
          Try Technical Quotation <ArrowRight className="inline size-3" aria-hidden="true" />
        </Link>
      </p>

      <QuotationAppTabs activeTab={activeTab} onTabChange={setActiveTab} calculatorLabel="Calculator" isManager={isManager} />

      {activeTab === 'template' && config && <TemplateSettingsTab config={config} />}
      {activeTab === 'pricing' && config && <PricingQuotationSettingsTab config={config} />}

      {activeTab === 'calculator' && (
        <>
      {downloadPdf.isPending && <p role="status" className={styles.fieldHint}>Preparing this quotation. You can edit it when the download finishes.</p>}
      <fieldset disabled={downloadPdf.isPending} aria-label="Quotation details" className="m-0 min-w-0 border-0 p-0">
      {isLoading && <p style={{ color: 'var(--c-muted)' }}>Loading…</p>}
      <div className={styles.card}>
        <div className={styles.grid2}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="quotation-plot-type">Plot type</label>
            <select id="quotation-plot-type" className={styles.select} value={plotChoice} onChange={(e) => {
              const next = PLOT_TYPES.find(option => option.value === e.target.value);
              if (next) setPlotChoice(next.value);
            }}>
              {PLOT_TYPES.map(({value, label}) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          {!catalogSize && (
          <div className={styles.field}>
            <label className={styles.label} htmlFor="quotation-plot-quantity">No. of plots</label>
            <input
              id="quotation-plot-quantity"
              className={styles.input}
              type="number"
              min={0.5}
              step={0.5}
              value={noPlots}
              onChange={(e) => {
                setNoPlotsTouched(true);
                setNoPlots(Math.max(0.5, Number(e.target.value) || 0.5));
              }}
            />
          </div>
          )}
        </div>
        <Link to="/dashboard/quotation/builder" className={styles.mixedLink}>Mixed plots &amp; custom payments <ArrowRight className="inline size-3" aria-hidden="true" /></Link>
      </div>
      {catalogSize ? (
        <MixedQuotationScreen key={catalogSize} singlePlot={{size: catalogSize, client, onClientChange: setClient}} />
      ) : (
        <>
      <div className={styles.card}>
        <div className={styles.field}>
          <label className={styles.label}>Payment plan</label>
          <select className={styles.select} value={plan} onChange={(e) => setPlan(e.target.value as PaymentPlanKey)}>
            {PLANS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="quote-discount-mode">Additional quotation discount</label>
          <select id="quote-discount-mode" className={styles.select} value={discountMode} onChange={(e) => setDiscountMode(e.target.value as typeof discountMode)}>
            <option value="none">No additional discount</option>
            <option value="amount">Discount amount (GHS)</option>
            <option value="percent">Discount percent (%)</option>
          </select>
          <p className={styles.fieldHint}>Applied after the company plot discount and before plan interest. This quotation only.</p>
        </div>
        {discountMode !== 'none' && <div className={styles.field}>
          <label className={styles.label} htmlFor="quote-discount-value">{discountMode === 'amount' ? 'Additional discount (GHS)' : 'Additional discount (%)'}</label>
          <input id="quote-discount-value" className={styles.input} type="number" min={0} max={discountMode === 'percent' ? 100 : discountBase} step={discountMode === 'amount' ? '0.01' : 'any'} value={discountInput} onChange={(e) => setDiscountInput(e.target.value)} aria-invalid={!!discountError} aria-describedby={discountError ? 'quote-discount-error' : undefined} />
          {discountError && <p id="quote-discount-error" className={styles.fieldError} role="alert">{discountError}</p>}
        </div>}
        {plan !== 'Full Payment' && <>
        <div className={styles.field}>
          <label className={styles.label}>Deposit calculation</label>
          <select
            className={styles.select}
            value={depositIncludesInterest ? 'with' : 'without'}
            onChange={(e) => setDepositIncludesInterest(e.target.value === 'with')}
            disabled={depositMode === 'amount' || depositMode === 'none'}
          >
            <option value="without">Before interest &mdash; percent of the net price only</option>
            <option value="with">After interest &mdash; percent of net + interest combined</option>
          </select>
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="quote-deposit-mode">Deposit method</label>
          <select
            className={styles.select}
            id="quote-deposit-mode"
            value={depositMode}
            onChange={(e) => setDepositMode(e.target.value as typeof depositMode)}
          >
            <option value="standard">Standard &mdash; {standardPct}% (set in Quotation Settings)</option>
            <option value="percent">Custom percent</option>
            <option value="amount">Fixed amount the client wants to pay</option>
            <option value="none">No deposit</option>
          </select>
        </div>
        {depositMode === 'none' && <div className={styles.field}>
          <p className={styles.fieldHint}>The full total, including extended payment charges, is split across the selected months.</p>
          <label className={styles.label}><input type="checkbox" checked={customNoDepositTerm}
            onChange={e => setCustomNoDepositTerm(e.target.checked)} /> Use a custom no-deposit term</label>
          {customNoDepositTerm && <>
            <label className={styles.label}>Agreed months
              <input className={styles.input} type="number" min={1} max={36} step={1} value={customMonths} onChange={e => setCustomMonths(e.target.value)} />
            </label>
            <label className={styles.label}>Agreed total extended payment charge (GHS)
              <input className={styles.input} inputMode="decimal" value={customCharge} onChange={e => setCustomCharge(e.target.value)} placeholder="Enter amount or 0" />
            </label>
          </>}
        </div>}
        {depositMode === 'percent' && (
          <div className={styles.field}>
            <label className={styles.label}>Deposit percent (%)</label>
            <input
              className={styles.input}
              type="number"
              min={0}
              max={100}
              step="any"
              placeholder={`e.g. ${standardPct}`}
              value={depositPercentInput}
              onChange={(e) => setDepositPercentInput(e.target.value)}
              aria-invalid={!!depositError}
              aria-describedby={depositError ? 'quote-deposit-error' : undefined}
            />
            {depositError && <p id="quote-deposit-error" className={styles.fieldError} role="alert">{depositError}</p>}
          </div>
        )}
        {depositMode === 'amount' && (
          <div className={styles.field}>
            <label className={styles.label}>Deposit amount (GHS)</label>
            <input
              className={styles.input}
              type="number"
              min={0}
              max={pricedTotals?.grand}
              step="0.01"
              placeholder="e.g. 15000"
              value={depositAmountInput}
              onChange={(e) => setDepositAmountInput(e.target.value)}
              aria-invalid={!!depositError}
              aria-describedby={depositError ? 'quote-deposit-error' : undefined}
            />
            {depositError && <p id="quote-deposit-error" className={styles.fieldError} role="alert">{depositError}</p>}
            <p className={styles.sub} style={{ marginTop: 6, fontSize: 12 }}>
              The monthly schedule below is calculated from the grand total minus this exact amount &mdash; the "before/after interest" choice above is ignored while this mode is active, since the deposit is no longer a
              percentage of anything.
            </p>
          </div>
        )}
        </>}
      </div>

      <div className={styles.card}>
        <div className={styles.field}>
          <label className={styles.label}>Customer name</label>
          <input className={styles.input} type="text" value={clientName} onChange={(e) => setClient({...client, name: e.target.value})} placeholder="Required to download a PDF" />
        </div>
        <div className={styles.grid2}>
          <div className={styles.field}>
            <label className={styles.label}>Contact / phone</label>
            <input className={styles.input} type="text" value={clientContact} onChange={(e) => setClient({...client, contact: e.target.value})} />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>Email</label>
            <input className={styles.input} type="email" value={clientEmail} onChange={(e) => setClient({...client, email: e.target.value})} />
          </div>
        </div>
        <div className={styles.field}>
          <label className={styles.label}>Address</label>
          <input className={styles.input} type="text" value={clientAddress} onChange={(e) => setClient({...client, address: e.target.value})} />
        </div>
      </div>

      {scheduleError && <p role="alert" className={styles.fieldError}>{scheduleError}</p>}
      {totals && (
        <>
          <div className={styles.card}>
            <SummaryRow label="List total" value={quoteMoney(totals.listTotal)} />
            {totals.standardDiscountTotal > 0 && <SummaryRow label="Company plot discount" value={`-${quoteMoney(totals.standardDiscountTotal)}`} />}
            {totals.additionalDiscountTotal > 0 && <SummaryRow label="Additional quotation discount" value={`-${quoteMoney(totals.additionalDiscountTotal)}`} />}
            <SummaryRow label="Net price before interest" value={quoteMoney(totals.net)} />
            {totals.interestTotal > 0 && <SummaryRow label={totals.depositMode === 'none' ? `Extended payment charges (${totals.planMonths} months)` : `Interest (${plan})`} value={quoteMoney(totals.interestTotal)} />}
            <SummaryRow label="Grand total" value={quoteMoney(totals.grand)} strong />
          </div>

          {totals.planMonths > 0 ? (
            <>
              <div className={styles.card}>
                <SummaryRow
                  label={
                    totals.depositMode === 'none' ? 'Deposit (none)' : depositMode === 'amount'
                      ? 'Deposit (fixed amount)'
                      : depositMode === 'percent' && depositPercentInput !== ''
                        ? `Deposit (${depositPercentInput}% of ${depositIncludesInterest ? 'net + interest' : 'net'})`
                        : `Deposit (${standardPct}% of ${depositIncludesInterest ? 'net + interest' : 'net'})`
                  }
                  value={quoteMoney(totals.deposit)}
                />
                <SummaryRow label="Balance after deposit" value={quoteMoney(totals.balance)} />
                <SummaryRow label={`Monthly due (${totals.planMonths} months)`} value={totals.depositMode === 'none' && totals.schedule.some(row => row.payment !== totals.monthlyDue) ? 'See exact schedule' : quoteMoney(totals.monthlyDue)} strong />
              </div>

              <div className={styles.sectitle}>Payment schedule</div>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Month</th>
                      <th>Opening</th>
                      <th>Payment</th>
                      <th>Closing</th>
                    </tr>
                  </thead>
                  <tbody>
                    {totals.schedule.map((row) => (
                      <tr key={row.month}>
                        <td>{row.month}</td>
                        <td>{quoteMoney(row.opening)}</td>
                        <td>{quoteMoney(row.payment)}</td>
                        <td>{quoteMoney(row.closing)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className={styles.fullPaymentNote}>Full Payment &mdash; the whole grand total is due at once, no installment schedule.</p>
          )}

          <p className={styles.fieldHint}>If you enter a phone number, Download PDF also tries to text the client a link to this quote.</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={styles.btn}
              disabled={!clientName.trim() || downloadPdf.isPending}
              onClick={() =>
                config && reviewedTotals && reviewKey &&
                downloadPdf.mutate({
                  totals: reviewedTotals,
                  isReviewedQuoteCurrent: () => latestReview.current === reviewKey,
                  noPlots,
                  plotType,
                  plan: reviewedTotals.depositMode === 'none' ? `${reviewedTotals.planMonths} Months` : plan,
                  client: { name: clientName.trim(), contact: clientContact.trim(), address: clientAddress.trim(), email: clientEmail.trim() },
                  config,
                })
              }
            >
              {downloadPdf.isPending ? 'Generating…' : (<span className="inline-flex items-center gap-1"><Download className="size-4" aria-hidden="true" /> Download PDF</span>)}
            </button>
            {downloadPdf.isError && <p role="alert" className="text-sm text-destructive">{downloadPdf.error.message}</p>}
            {/* docs/plans/41 Phase 5 (C2.6) -- optional, additive: generating a
                quotation here still works exactly as before either way. If the
                prospect is worth tracking, this carries the real figures
                already computed above straight into Add Lead instead of
                someone retyping them from scratch (or, worse, the prospect
                never becoming a lead at all). */}
            {totals.depositMode === 'none' ? <p className={styles.fieldHint}>Quotation only. This option does not create a deal.</p> : <button
              type="button"
              className={styles.btn}
              disabled={!clientName.trim()}
              onClick={() => {
                if (!config || !reviewedTotals) return;
                const draft = {
                    name: clientName.trim(),
                    contact: clientContact.trim(),
                    address: clientAddress.trim(),
                    plotType,
                    noPlots,
                    paymentPlan: plan,
                    unitPrice: pricingFor(config, plotType).list,
                    discount: reviewedTotals.discountTotal,
                    depositTarget: reviewedTotals.planMonths ? reviewedTotals.deposit : undefined,
                    leadSource: 'Quotation',
                    returnTo: '/dashboard/quotation',
                  } as const;
                saveQuotationLeadDraft(draft);
                navigate('/dashboard/pipeline/new', { state: draft });
              }}
            >
              <span className="inline-flex items-center gap-1"><UserPlus className="size-4" aria-hidden="true" /> Save as lead</span>
            </button>}
          </div>
        </>
      )}
        </>
      )}
      </fieldset>
        </>
      )}
    </div>
  );
}

function SummaryRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={styles.summaryRow}>
      <span className={styles.summaryLabel}>{label}</span>
      <span className={strong ? styles.summaryValStrong : styles.summaryVal}>{value}</span>
    </div>
  );
}

