"use client";

import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { ArrowLeft, Tag } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router';
import { z } from 'zod';
import { useCreateLead, useLeads } from '../hooks/useLeads';
import { CASH_PLOT_SIZES, cashCatalogPrice, commercialEstateName, isCatalogSalesPlotType } from '../../../shared/lib/plotSizeCatalog';
import { ESTATE_KEYS } from '../../../shared/lib/estates';
import { calculateCatalogSalesTerms } from '../../quotation/lib/catalogSalesTerms';
import { previewGrandTotal } from '../lib/pipelineLogic';
import { ghs, today } from '../../../shared/lib/format';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useConfig, usePricingPromotions } from '../../manager/hooks/useConfigSettings';
import { clientKey } from '../../clients/lib/groupClients';
import { useBanners } from '../../banners/hooks/useBanners';
import { useCreateReferral, useLinkReferralLead } from '../../referrals/hooks/useReferrals';
import { useLinkSiteVisitToLead } from '../../site-visits/hooks/useSiteVisits';
import { PartialPlotAdder } from '../components/PartialPlotAdder';
import { ClientRecognition } from '../components/recognition/ClientRecognition';
import { recognizeClients, safeOwner, type RecognitionLead } from '../components/recognition/recognition';
import { useRecognitionSearch } from '../components/recognition/useRecognitionSearch';
import { clearQuotationLeadDraft, readQuotationLeadDraft } from '../../quotation/lib/quotationLeadDraft';
import { quoteMoney } from '../../quotation/lib/quotationLogic';
import styles from './AddLeadScreen.module.css';

const PRIORITIES = ['High', 'Medium', 'Low'] as const;
// Port of v1's real LEAD_SOURCES constant (index.html:6282) verbatim --
// this is the actual "where did you hear about us?" list production
// uses, not a reinvented shorter one.
// 'Quotation' added for docs/plans/41 Phase 5 (C2.6) -- a real new source
// this system itself can now generate (the "Save as lead" action on the
// Quotation calculator), not a v1-ported value.
const LEAD_SOURCES = ['Banner', 'Referral', 'Facebook', 'Instagram', 'TikTok', 'Google', 'Website', 'Radio', 'TV', 'Quotation', 'Other'] as const;

// Port of formAddLead()/readLeadForm() (index.html:14132-14198), widened to
// close a real completeness gap the user caught live: source/priority/
// address/discount/date/site-visit/deposit-target/next-action are all
// real fields v1 captures at intake that this screen didn't. discount and
// depositTarget are kept OUTSIDE the zod-coerced-number pipeline (plain
// string fields, parsed by hand below) rather than z.coerce.number() --
// coercing an empty string through Number() silently becomes 0, which is
// a real distinct value here (an explicit zero) from "leave it blank, use
// the computed default" -- the same string-until-parsed pattern Pipeline
// Detail's own Plot & Pricing edit already uses for discount. leadSource/
// bannerId/referrer fields are deliberately NOT part of the zod schema at
// all -- same reasoning as v1's own collectLeadSourceValue(), a separate
// concern collected at submit time, not a validated form field. KYC
// (nationality/occupation/ID/etc.) is deliberately NOT here -- a real,
// separate, still-unbuilt capture screen of its own.
const schema = z.object({
  name: z.string().trim().min(1, 'Required'),
  contact: z.string().trim().min(1, 'Required'),
  address: z.string().optional(),
  date: z.string().optional(),
  plotType: z.enum(['Full Plot', 'Half Plot', CASH_PLOT_SIZES['70x70'].label, CASH_PLOT_SIZES['100x100'].label]),
  salesEstateKey: z.enum(ESTATE_KEYS).optional(),
  extendedCharge: z.string().optional(),
  noPlots: z.coerce.number().min(0.5),
  unitPrice: z.coerce.number().min(1, 'Required'),
  discount: z.string().optional(),
  paymentPlan: z.enum(['Full Payment', '3 Months', '6 Months', '9 Months', '12 Months']),
  priority: z.string().optional(),
  siteVisit: z.enum(['No', 'Yes']).optional(),
  depositTarget: z.string().optional(),
  amtPaid: z.coerce.number().min(0),
  nextAction: z.string().optional(),
  notes: z.string().optional(),
});
// z.input (not z.infer/z.output) -- the form's raw field values are
// pre-coercion (string from <input type="number">), zodResolver coerces on
// submit. Using the output type here is the classic RHF+Zod type mismatch.
type FormInput = z.input<typeof schema>;
type FormOutput = z.output<typeof schema>;

// Premium UI Rebuild spec, Section 6.D/11: "Long forms: two-column
// desktop grid... financial fields visually distinct... calculated
// totals should appear immediately... sticky action bar." Real
// correction, caught live twice now: the first pass was a single flat
// column of plain inputs with large dead space either side on desktop --
// fixed by regrouping into real cards across a main+side grid. The
// second pass then force-stretched the Notes card to fill whatever
// leftover vertical space that left (a real CSS hack, not a real fix --
// see AddLeadScreen.module.css's own history). This version removes that
// stretch entirely: the columns balance because there's real content on
// both sides (this pass added a genuine Details card + a Source card),
// not because a card was forced to grow into empty space.
export function AddLeadScreen() {
  const navigate = useNavigate();
  const location = useLocation();
  const [quotationDraft] = useState(readQuotationLeadDraft);
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  // Company Leads' own "+ Add lead" passes agentKeyOverride:'company' so
  // this creates into that real pool instead of the signed-in staff
  // member's own pipeline -- see useCreateLead's own comment for why the
  // auto follow-up task is also skipped in that case.
  // `siteVisitIdToLink`: Phase 5 (C2.1) "Convert to lead" quick-action on
  // an unlinked walk-in site visit -- same prefill-via-router-state shape
  // Client Database's "+ New deal for this client" already established,
  // with one real addition: the originating visit's own id, so the new
  // lead can be linked back to it right after creation (see onSubmit).
  // `plotType`/`noPlots`/`paymentPlan`/`address`/`leadSource`: Phase 5
  // (C2.6) "Save as lead" on the Quotation calculator -- carries over the
  // real figures already computed there instead of making staff retype
  // them, same reduce-manual-re-entry goal as `siteVisitIdToLink` above.
  const prefill = (location.state ?? quotationDraft) as {
    name?: string;
    contact?: string;
    returnTo?: string;
    agentKeyOverride?: string;
    agentNameOverride?: string;
    siteVisitIdToLink?: string;
    plotType?: FormInput['plotType'];
    salesEstateKey?: FormInput['salesEstateKey'];
    extendedCharge?: string;
    noPlots?: number;
    paymentPlan?: FormInput['paymentPlan'];
    unitPrice?: number;
    discount?: number;
    depositTarget?: number;
    address?: string;
    leadSource?: string;
  } | null;
  useEffect(() => {
    if (quotationDraft) clearQuotationLeadDraft();
  }, [quotationDraft]);
  const createLead = useCreateLead(prefill?.agentKeyOverride, prefill?.agentNameOverride);
  const linkSiteVisitToLead = useLinkSiteVisitToLead();
  const { data: leads } = useLeads();
  const { data: config } = useConfig();
  const { data: promotions } = usePricingPromotions();
  const { data: banners } = useBanners();
  const createReferral = useCreateReferral();
  const linkReferralLead = useLinkReferralLead();
  const [saveNotice, setSaveNotice] = useState<{ leadPath: string; message: string; siteVisitId?: string; leadId: string; depositMessage?: string } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Source-attribution sub-state -- deliberately not part of the RHF/zod
  // form (see the schema's own comment above), mirrors v1's
  // LEAD_SOURCE_STATE object exactly: bannerId when the source is
  // Banner, referrer identity when it's a Referral.
  const [source, setSource] = useState(prefill?.leadSource ?? '');
  const [bannerArea, setBannerArea] = useState('');
  const [bannerId, setBannerId] = useState('');
  const [referredByExisting, setReferredByExisting] = useState<'yes' | 'no' | ''>('');
  const [referrerQuery, setReferrerQuery] = useState('');
  const [referrer, setReferrer] = useState<{ id: string; name: string; contact: string } | null>(null);
  const [discountMode, setDiscountMode] = useState<'total' | 'perplot'>('total');

  // Client Database's "+ New deal for this client" row action lands here
  // with the client's name/contact pre-filled via router state -- a real,
  // grounded answer to Master Rebuild Spec 17.2's "duplicate detection
  // before creating a new client" requirement: instead of trying to
  // fuzzy-match on submit, the one place a NEW client actually gets typed
  // in is checked live as they type (below), so a would-be duplicate is
  // caught before it's ever saved, not after.
  // `returnTo` lets Master Pipeline's own "+ Add lead" send the agent back
  // to /dashboard/pipeline instead of the hardcoded /dashboard/pipeline --
  // same reasoning as PipelineDetailScreen's own backTo fix, just threaded
  // through router state since this screen has no other way to know which
  // list it was opened from.
  const returnTo = prefill?.returnTo ?? '/dashboard/pipeline';
  // Tracks whether the staff member has actually typed into Unit Price
  // themselves -- while false, it auto-fills from config the moment
  // plotType or config changes (see the effect below), matching the
  // user's own explicit ask ("I expect the system to display
  // automatically the unit price"); the moment they type a real
  // override, auto-fill stops so it never clobbers a deliberate custom
  // price.
  const [unitPriceManuallyEdited, setUnitPriceManuallyEdited] = useState(prefill?.unitPrice != null);
  // Same pattern as unitPriceManuallyEdited above -- No. of plots is a
  // full-plot-equivalent count (0.5 IS one standard Half Plot, not "half
  // of a half plot"; see previewGrandTotal's own comment in
  // pipelineLogic.ts for the real production bug this fixed), so
  // switching plot type re-defaults it to the standard single-unit value
  // (0.5 for Half, 1 for Full) unless the staff member has typed their
  // own number -- e.g. via the partial-plot calculator below, or a real
  // multi-plot deal.
  const [noPlotsManuallyEdited, setNoPlotsManuallyEdited] = useState(prefill?.noPlots != null);
  // Same pattern again -- an active Promotional pricing window (Settings)
  // auto-fills unit price (mode 'increase') or the discount field (mode
  // 'discount') for a matching new lead, but only while the staff member
  // hasn't typed their own override.
  const [discountManuallyEdited, setDiscountManuallyEdited] = useState(prefill?.discount != null);
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(schema),
    defaultValues: {
      plotType: prefill?.plotType ?? 'Full Plot',
      salesEstateKey: prefill?.salesEstateKey,
      extendedCharge: prefill?.extendedCharge,
      noPlots: prefill?.noPlots ?? 1,
      paymentPlan: prefill?.paymentPlan ?? 'Full Payment',
      unitPrice: prefill?.unitPrice,
      discount: prefill?.discount != null ? String(prefill.discount) : undefined,
      depositTarget: prefill?.depositTarget != null ? String(prefill.depositTarget) : undefined,
      amtPaid: 0,
      date: today(),
      siteVisit: 'No',
      name: prefill?.name ?? '',
      contact: prefill?.contact ?? '',
      address: prefill?.address ?? '',
    },
  });

  // Master Spec Section 4.4: amt_paid is never a free field -- only
  // Elias/Management can actually log a payment at all (real payments_ins
  // RLS), so an ordinary agent never sees this field; the lead is simply
  // created with nothing paid yet, and payments come in through Log
  // Payment afterward like every other payment does.
  const canLogDeposit = profile?.role === 'manager' || profile?.key === 'elias';

  const plotType = watch('plotType') || 'Full Plot';
  const catalog = isCatalogSalesPlotType(plotType);
  const extendedCharge = watch('extendedCharge') ?? '';
  const unitPrice = watch('unitPrice') || 0;
  const noPlots = watch('noPlots') || 0;
  const amtPaid = watch('amtPaid') || 0;
  const paymentPlan = watch('paymentPlan') || 'Full Payment';
  const discountRaw = watch('discount');
  // "Discount is per plot" means per unit of the type actually being
  // bought (per Half Plot if that's selected, per Full Plot otherwise) --
  // noPlots itself is a full-plot-equivalent count (0.5 = one Half Plot,
  // see previewGrandTotal's own comment), so the multiplier here is qty
  // (how many of the selected type that represents), not noPlots directly,
  // or a per-plot discount on a Half Plot deal would silently come out
  // half of what was typed.
  const eqPerUnit = plotType === 'Half Plot' ? 0.5 : 1;
  const qtyOfType = Number(noPlots || eqPerUnit) / eqPerUnit;
  const discountNum = discountRaw != null && discountRaw !== '' ? (discountMode === 'perplot' ? Number(discountRaw) * qtyOfType : Number(discountRaw)) : null;

  // Real feature: a promo window (Settings > Promotional pricing window)
  // only ever applies to a lead being created NOW, matched by plot type
  // and this lead's own date -- never a retroactive change to any
  // existing lead. `watchedDate` falls back to today() so an as-yet-blank
  // Date field still resolves to "today" for the lookup, matching the
  // form's own default.
  const watchedDateRaw = watch('date');
  const watchedDate = watchedDateRaw?.trim() ? watchedDateRaw : today();
  const activePromo = catalog ? null : (promotions ?? []).find((p) => (p.plotType === 'Both' || p.plotType === plotType) && watchedDate >= p.dateFrom && watchedDate <= p.dateTo) ?? null;
  const activePromoId = activePromo?.id;

  // Real interest-by-payment-plan/discount-aware pricing (previewGrandTotal,
  // same engine Pipeline Detail's own edit already uses), not the naive
  // unitPrice*noPlots this screen used before -- that silently under-priced
  // every lead created on any plan other than Full Payment, since a 3/6/9/
  // 12-month plan's real interest was never included in what got stored.
  // Falls back to the plain multiplication for the one render before
  // config has loaded, rather than crashing on an undefined config.
  const catalogTerms = catalog ? calculateCatalogSalesTerms({
    plotType, quantity: Number(noPlots), unitPrice: Number(unitPrice), discount: discountNum ?? 0, paymentPlan, extendedCharge,
  }) : null;
  const preview = catalog
    ? catalogTerms ?? { net: 0, interest: 0, grand: 0, disc: 0, listPrice: 0 }
    : config
    ? previewGrandTotal(config, plotType, Number(noPlots), Number(unitPrice), discountNum, paymentPlan)
    : { net: Number(unitPrice) * Number(noPlots), interest: 0, grand: Number(unitPrice) * Number(noPlots), disc: 0, listPrice: 0 };
  const grandTotal = preview.grand;
  const balanceAfter = Math.max(grandTotal - Number(amtPaid), 0);
  const depositTargetRaw = watch('depositTarget');
  const depositTargetPreview = depositTargetRaw?.trim() ? Number(depositTargetRaw) : Math.round(preview.net * ((config?.defaultDepositPct ?? 30) / 100) * 100) / 100;

  // Real fix for the user's own explicit ask, live: "when I select either
  // half or full plot I expect the system to know this basic principle
  // and display automatically the unit price" -- auto-fills the moment
  // plotType or config changes, but only while the staff member hasn't
  // typed a real override into the field themselves (see
  // unitPriceManuallyEdited above).
  useEffect(() => {
    if (!config || unitPriceManuallyEdited) return;
    const standard = plotType === CASH_PLOT_SIZES['70x70'].label ? cashCatalogPrice('70x70', config)
      : plotType === CASH_PLOT_SIZES['100x100'].label ? cashCatalogPrice('100x100', config)
        : plotType === 'Half Plot' ? config.halfPrice : config.fullPrice;
    const promoBump = activePromo?.mode === 'increase' ? activePromo.amountPerPlot : 0;
    setValue('unitPrice', standard + promoBump);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, plotType, unitPriceManuallyEdited, activePromoId, setValue]);

  useEffect(() => {
    if (noPlotsManuallyEdited) return;
    setValue('noPlots', plotType === 'Half Plot' ? 0.5 : 1);
  }, [plotType, noPlotsManuallyEdited, setValue]);

  // Promo's own discount reuses the existing "Discount is per plot" mode
  // (amount x qty-of-type, same convention a staff member picks manually)
  // rather than a second discount-scaling path.
  useEffect(() => {
    if (discountManuallyEdited) return;
    if (activePromo?.mode === 'discount') {
      setDiscountMode('perplot');
      setValue('discount', String(activePromo.amountPerPlot));
    } else {
      setValue('discount', '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePromoId, discountManuallyEdited, setValue]);

  const watchedName = watch('name') || '';
  const watchedContact = watch('contact') || '';
  const owner = safeOwner(profile?.key ?? '', profile?.role, prefill?.agentKeyOverride);
  const localCandidates = owner === profile?.key ? leads : undefined;
  const recognition = useRecognitionSearch(profile?.key ?? '', profile?.role, owner, watchedName, !demoMode);
  const [selectedRecognition, setSelectedRecognition] = useState<RecognitionLead | null>(null);
  const [confirmedNewDeal, setConfirmedNewDeal] = useState('');
  const personKey = watchedName.trim() && watchedContact.trim() ? clientKey(watchedName, watchedContact) : '';
  const selected = personKey && selectedRecognition?.agent === owner
    && clientKey(selectedRecognition.name, selectedRecognition.contact) === personKey ? selectedRecognition : null;
  const candidates = useMemo(() => [...(recognition.rows ?? []), ...(localCandidates ?? [])], [recognition.rows, localCandidates]);
  const recognitionMatches = useMemo(() => selected ? [] : recognizeClients(candidates, watchedName, owner),
    [selected, candidates, watchedName, owner]);
  const exactExisting = selected || (personKey ? candidates.find((lead) => lead.agent === owner
    && clientKey(lead.name, lead.contact) === personKey) : undefined);
  const newDealAcknowledged = !!exactExisting && confirmedNewDeal === personKey;
  function chooseExistingClient(lead: RecognitionLead) {
    if (lead.agent !== owner) return;
    setSelectedRecognition(lead);
    setConfirmedNewDeal('');
    setSaveError(null);
    setValue('name', lead.name, { shouldDirty: true, shouldValidate: true });
    setValue('contact', lead.contact, { shouldDirty: true, shouldValidate: true });
  }

  const bannerAreas = useMemo(() => Array.from(new Set((banners ?? []).map((b) => b.area))).sort(), [banners]);
  const bannersInArea = useMemo(() => (banners ?? []).filter((b) => b.area === bannerArea), [banners, bannerArea]);

  const referrerMatches = useMemo(() => {
    const q = referrerQuery.trim().toLowerCase();
    if (q.length < 2) return [];
    return (leads ?? []).filter((l) => l.name.toLowerCase().includes(q)).slice(0, 6);
  }, [referrerQuery, leads]);

  async function onSubmit(values: FormOutput) {
    setSaveError(null);
    const submitIdentity = clientKey(values.name, values.contact);
    const submitMatch = (selectedRecognition?.agent === owner && clientKey(selectedRecognition.name, selectedRecognition.contact) === submitIdentity)
      || candidates.some((lead) => lead.agent === owner && clientKey(lead.name, lead.contact) === submitIdentity);
    if (recognition.checking && !submitMatch) {
      setSaveError("Wait for the client check before saving.");
      return;
    }
    if (submitMatch && confirmedNewDeal !== submitIdentity) {
      setSaveError('This client is already in this pipeline. Open the existing deal or confirm that you want to add a separate deal.');
      return;
    }
    const discount = values.discount?.trim() ? discountNum ?? undefined : undefined;
    const depositTarget = values.depositTarget?.trim() ? Number(values.depositTarget) : undefined;
    if (catalog && (!catalogTerms || !values.salesEstateKey ||
        (values.depositTarget?.trim() && (!Number.isFinite(depositTarget) || depositTarget! < 0 || depositTarget! > catalogTerms.grand)) ||
        values.amtPaid > catalogTerms.grand)) {
      setSaveError('Verify the estate, whole-plot quantity, price, agreed charge and deposit before saving.');
      return;
    }
    const { extendedCharge: _charge, salesEstateKey, ...leadValues } = values;
    const { lead, depositError } = await createLead.mutateAsync({
      ...leadValues,
      ...(catalog ? {salesEstateKey} : {}),
      address: values.address?.trim() || undefined,
      priority: values.priority || undefined,
      discount: catalog ? catalogTerms?.disc : discount,
      depositTarget: catalog && paymentPlan !== 'Full Payment' ? depositTarget ?? depositTargetPreview : depositTarget,
      nextAction: values.nextAction?.trim() || undefined,
      netTotal: preview.net,
      grandTotal: preview.grand,
      leadSource: source || undefined,
      bannerId: source === 'Banner' ? bannerId || undefined : undefined,
    });
    // Mirrors v1's saveNewLead(): a Referral source with an existing
    // client actually picked creates a real Referral row and links it to
    // the brand-new lead -- fire-and-forget the same way v1's own
    // apiInsertReferral call is (a lost referral credit is a lesser harm
    // than losing the lead itself over a secondary write failing).
    if (source === 'Referral' && referrer) {
      try {
        const referral = await createReferral.mutateAsync({ referrerLeadId: referrer.id, referredName: lead.name, referredContact: lead.contact, referredNoPlots: lead.noPlots });
        await linkReferralLead.mutateAsync({ id: referral.id, leadId: lead.id });
      } catch {
        // Non-fatal -- see comment above.
      }
    }
    let linkFailed = false;
    if (prefill?.siteVisitIdToLink) {
      try {
        await linkSiteVisitToLead.mutateAsync({ id: prefill.siteVisitIdToLink, leadId: lead.id });
      } catch {
        // The lead is saved, but the visit must not appear linked until the
        // second write succeeds. Keep the lead ID and offer a safe retry.
        linkFailed = true;
      }
    }
    if (depositError || linkFailed) {
      setSaveNotice({
        leadId: lead.id,
        leadPath: prefill?.agentKeyOverride === 'company' ? `/dashboard/company-leads/${lead.id}` : `/dashboard/pipeline/${lead.id}`,
        siteVisitId: linkFailed ? prefill?.siteVisitIdToLink : undefined,
        depositMessage: depositError ?? undefined,
        message: linkFailed ? `Lead saved in ${prefill?.agentKeyOverride === 'company' ? 'Company Leads' : prefill?.agentNameOverride ? `${prefill.agentNameOverride}’s pipeline` : 'your pipeline'}, but the visit could not be linked. Retry the link before leaving this page.${depositError ? ` ${depositError}` : ''}` : depositError!,
      });
      return;
    }
    navigate(returnTo);
  }

  if (saveNotice) {
    return (
      <div className={styles.wrap}>
        <h1 className={styles.title}>Lead saved</h1>
        <p className={styles.err} style={{ marginTop: 8 }} role="alert">{saveNotice.message}</p>
        <div className={styles.actions} style={{ marginTop: 16 }}>
          {saveNotice.siteVisitId && <button type="button" className={styles.save} disabled={linkSiteVisitToLead.isPending} onClick={async () => {
            try {
              await linkSiteVisitToLead.mutateAsync({ id: saveNotice.siteVisitId!, leadId: saveNotice.leadId });
              if (saveNotice.depositMessage) setSaveNotice({ ...saveNotice, siteVisitId: undefined, message: saveNotice.depositMessage });
              else navigate(returnTo);
            } catch {
              setSaveNotice((current) => current ? { ...current, message: 'The lead is saved, but the visit link still failed. Retry or open the lead and ask Management to resolve the link.' } : current);
            }
          }}>{linkSiteVisitToLead.isPending ? 'Linking…' : 'Retry linking visit'}</button>}
          <button type="button" className={styles.save} onClick={() => navigate(saveNotice.leadPath)}>
            Open the lead
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.wrap}>
      {/* Real user complaint: every screen that navigates into a new page
          only had its way back at the very bottom of a long form (the
          Cancel button below), so landing here gave no visible way back
          without scrolling through the whole thing or using the browser's
          own back button. Same returnTo destination Cancel already uses,
          just also surfaced immediately at the top. */}
      <button type="button" className={styles.backLink} onClick={() => navigate(returnTo)}>
        <ArrowLeft className="size-4" aria-hidden="true" /> Back
      </button>
      <h1 className={styles.title}>{prefill?.agentKeyOverride === 'company' ? 'Add to Company Leads' : 'Add to pipeline'}</h1>
      <p className={styles.sub}>{prefill?.agentKeyOverride === 'company' ? 'This lead belongs to the company pool and will not appear in a personal pipeline.' : prefill?.agentNameOverride && prefill.agentKeyOverride !== profile?.key ? `This lead will be saved in ${prefill.agentNameOverride}’s pipeline.` : 'This lead will be saved in your pipeline.'}</p>
      <form onSubmit={handleSubmit(onSubmit)}>
        <div className={styles.grid}>
          <div className={styles.mainCol}>
            <div className={styles.card}>
              <div className={styles.cardTitle}>Client</div>
              <div className={styles.grid2}>
                <div className={styles.field}>
                  <label className={styles.label}>Lead name *</label>
                  <input className={styles.input} placeholder="e.g. Kwame Mensah" {...register('name', { onChange: () => setConfirmedNewDeal('') })} />
                  {errors.name && <div className={styles.err}>{errors.name.message}</div>}
                  <ClientRecognition matches={recognitionMatches} onPick={chooseExistingClient} />
                  {!selected && (recognition.refine || recognitionMatches.length === 6) &&
                    <p className={styles.hint}>Not seeing the client? Type more of their first or last name.</p>}
                  {!recognitionMatches.length && recognition.checking && !selected && <p className={styles.hint} role="status">Checking this pipeline…</p>}
                  {recognition.unavailable && !selected && <p className={styles.hint}>Live suggestions are unavailable. Verify the client before saving.</p>}
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>Contact *</label>
                  <input className={styles.input} placeholder="e.g. +233 24 400 1234" {...register('contact', { onChange: () => setConfirmedNewDeal('') })} />
                  {errors.contact && <div className={styles.err}>{errors.contact.message}</div>}
                  <p className={styles.hint}>Include the country code for clients outside Ghana (e.g. +44…, +1…).</p>
                </div>
              </div>
              <div className={styles.grid2}>
                <div className={styles.field}>
                  <label className={styles.label}>Date added</label>
                  <input className={styles.input} type="date" {...register('date')} />
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>Address</label>
                  <input className={styles.input} placeholder="Client's physical address" {...register('address')} />
                </div>
              </div>
              {exactExisting && (
                <div className="grid gap-2 rounded-md border border-border p-3 text-sm">
                  <p>Existing client: <strong>{exactExisting.name}</strong>. This form does not change the original deal.</p>
                  <a className="w-fit font-medium underline underline-offset-2"
                    href={`/dashboard/${owner === 'company' ? 'company-leads' : 'pipeline'}/${encodeURIComponent(exactExisting.id)}`}
                    target="_blank" rel="noopener noreferrer">Open existing deal (new tab)</a>
                  <label className="flex min-h-10 items-center gap-2">
                    <input type="checkbox" checked={newDealAcknowledged}
                      onChange={(event) => setConfirmedNewDeal(event.target.checked ? personKey : '')} />
                    Save as a separate new deal for this client
                  </label>
                </div>
              )}
            </div>

            <div className={styles.card}>
              <div className={styles.cardTitle}>Plot &amp; pricing</div>
              <div className={styles.grid2}>
                <div className={styles.field}>
                  <label className={styles.label}>Plot type</label>
                  <select className={styles.select} {...register('plotType', { onChange: (event) => {
                    if (catalog || isCatalogSalesPlotType(event.target.value)) {
                      setNoPlotsManuallyEdited(false);
                      setUnitPriceManuallyEdited(false);
                      setValue('discount', '');
                      setValue('extendedCharge', '');
                      setValue('depositTarget', '');
                    }
                  } })}>
                    <option>Full Plot</option>
                    <option>Half Plot</option>
                    {Object.values(CASH_PLOT_SIZES).map(size => <option key={size.label}>{size.label}</option>)}
                  </select>
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>No. of plots</label>
                  <input className={styles.input} type="number" min={catalog ? 1 : 0.5} step={catalog ? 1 : 0.5} {...register('noPlots', { onChange: () => setNoPlotsManuallyEdited(true) })} />
                </div>
              </div>
              {config && !isCatalogSalesPlotType(plotType) && (
                <PartialPlotAdder
                  config={config}
                  plotType={plotType}
                  onAdd={(eq) => {
                    setNoPlotsManuallyEdited(true);
                    setValue('noPlots', Math.round((Number(noPlots || 0) + eq) * 100) / 100);
                  }}
                />
              )}
              {catalog && <label className={styles.field}>Estate
                <select className={styles.select} {...register('salesEstateKey', { setValueAs: (value) => value || undefined })}>
                  <option value="">Choose estate</option>
                  {ESTATE_KEYS.map(key => <option key={key} value={key}>{commercialEstateName(key)}</option>)}
                </select>
              </label>}
              <div className={styles.field}>
                <label className={styles.label}>Unit price (GHS) *</label>
                <input className={styles.input} type="number" step={catalog ? "0.01" : undefined} {...register('unitPrice', { onChange: () => setUnitPriceManuallyEdited(true) })} />
                {errors.unitPrice && <div className={styles.err}>{errors.unitPrice.message}</div>}
                {config && (
                  <p className={styles.hint}>
                    {catalog ? 'Cash list price: ' + ghs(plotType === CASH_PLOT_SIZES['70x70'].label ? cashCatalogPrice('70x70', config) : cashCatalogPrice('100x100', config))
                      : `Standard rate: Full Plot ${ghs(config.fullPrice)} · Half Plot ${ghs(config.halfPrice)}`}
                    {unitPriceManuallyEdited && Number(unitPrice) !== preview.listPrice ? ' — you’ve entered a custom price.' : ''}
                  </p>
                )}
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Discount (GHS)</label>
                <div className={styles.discModeRow}>
                  <button type="button" className={`${styles.discModeChip} ${discountMode === 'total' ? styles.discModeChipOn : ''}`} onClick={() => setDiscountMode('total')}>
                    Discount is a total
                  </button>
                  <button type="button" className={`${styles.discModeChip} ${discountMode === 'perplot' ? styles.discModeChipOn : ''}`} onClick={() => setDiscountMode('perplot')}>
                    Discount is per plot
                  </button>
                </div>
                <input
                  className={styles.input}
                  type="number"
                  step={catalog ? "0.01" : undefined}
                  placeholder={catalog ? "No discount unless agreed" : "Leave blank to use the standard rate"}
                  {...register('discount', { onChange: () => setDiscountManuallyEdited(true) })}
                />
                {activePromo && (
                  <p className={styles.hint}>
                    <Tag className="inline size-3" aria-hidden="true" /> Promo active for this date/plot type: {activePromo.mode === 'discount' ? `extra ${ghs(activePromo.amountPerPlot)} discount` : `${ghs(activePromo.amountPerPlot)} price increase`} per plot, through{' '}
                    {activePromo.dateTo}.
                  </p>
                )}
              </div>
              {catalog && paymentPlan !== 'Full Payment' && <label className={styles.field}>Agreed extended payment charge (GHS)
                <input className={styles.input} inputMode="decimal" placeholder="Enter amount or 0" {...register('extendedCharge')} />
              </label>}
              <div className={styles.grid2}>
                <div className={styles.field}>
                  <label className={styles.label}>Payment plan</label>
                  <select className={styles.select} {...register('paymentPlan')}>
                    <option>Full Payment</option>
                    <option>3 Months</option>
                    <option>6 Months</option>
                    <option>9 Months</option>
                    <option>12 Months</option>
                  </select>
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>Site visit done?</label>
                  <select className={styles.select} {...register('siteVisit')}>
                    <option>No</option>
                    <option>Yes</option>
                  </select>
                </div>
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Deposit target (GHS)</label>
                <input className={styles.input} type="number" min={0} step="0.01" placeholder={`auto = ${config?.defaultDepositPct ?? 30}% (${ghs(depositTargetPreview)})`} {...register('depositTarget')} />
                <p className={styles.hint}>Only matters on an installment plan — the monthly schedule begins once this is fully paid.</p>
              </div>
            </div>

            <div className={styles.card}>
              <div className={styles.cardTitle}>Where did they hear about us?</div>
              <div className={styles.field}>
                <select className={styles.select} value={source} onChange={(e) => { setSource(e.target.value); setBannerArea(''); setBannerId(''); setReferredByExisting(''); setReferrer(null); }}>
                  <option value="">Select…</option>
                  {LEAD_SOURCES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </div>
              {source === 'Banner' && (
                <div className={styles.grid2}>
                  <div className={styles.field}>
                    <label className={styles.label}>Area</label>
                    <select className={styles.select} value={bannerArea} onChange={(e) => { setBannerArea(e.target.value); setBannerId(''); }}>
                      <option value="">Select an area…</option>
                      {bannerAreas.map((a) => (
                        <option key={a}>{a}</option>
                      ))}
                    </select>
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>Banner</label>
                    <select className={styles.select} value={bannerId} onChange={(e) => setBannerId(e.target.value)} disabled={!bannerArea}>
                      <option value="">{bannerArea ? bannersInArea.length ? 'Select a banner…' : 'No banners in this area yet' : 'Select an area first…'}</option>
                      {bannersInArea.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                    <p className={styles.hint}>This lead will count toward this banner's totals in Banner Tracking.</p>
                  </div>
                </div>
              )}
              {source === 'Referral' && (
                <div className={styles.field}>
                  <label className={styles.label}>Referred by an existing client?</label>
                  <div className={styles.discModeRow} style={{ marginBottom: 8 }}>
                    <button type="button" className={`${styles.discModeChip} ${referredByExisting === 'no' ? styles.discModeChipOn : ''}`} onClick={() => { setReferredByExisting('no'); setReferrer(null); }}>
                      No / not sure
                    </button>
                    <button type="button" className={`${styles.discModeChip} ${referredByExisting === 'yes' ? styles.discModeChipOn : ''}`} onClick={() => setReferredByExisting('yes')}>
                      Yes, search for them
                    </button>
                  </div>
                  {referredByExisting === 'yes' && !referrer && (
                    <>
                      <input className={styles.input} placeholder="Start typing their name…" value={referrerQuery} onChange={(e) => setReferrerQuery(e.target.value)} />
                      {referrerMatches.length > 0 && (
                        <div className={styles.pickerList}>
                          {referrerMatches.map((l) => (
                            <button key={l.id} type="button" className={styles.pickerRow} onClick={() => { setReferrer({ id: l.id, name: l.name, contact: l.contact }); setReferrerQuery(''); }}>
                              <div className={styles.pickerName}>{l.name}</div>
                              <div className={styles.pickerMeta}>{l.contact}</div>
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                  {referrer && (
                    <p className={styles.hint}>
                      Referred by <strong>{referrer.name}</strong>{' '}
                      <button type="button" className={styles.changeLink} onClick={() => setReferrer(null)}>
                        Change
                      </button>
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className={styles.sideCol}>
            <div className={styles.totalCard}>
              {/* Full transparent breakdown (Net -> +Interest -> Grand),
                  not just a bare Grand Total -- real fix for exactly what
                  the user flagged live: a single opaque number gives no
                  way to see whether the plan's real interest was actually
                  applied, which is what made a correctly-computed total
                  look untrustworthy. Matches v1's own paintCalc() breakdown
                  (Net total / +Interest / Grand total / Balance / Deposit
                  target) field-for-field. */}
              <div className={styles.calcRow}>
                <span className={styles.calcLabel}>Net total</span>
                <span className={styles.calcVal}>{quoteMoney(preview.net)}</span>
              </div>
              {preview.interest > 0 && (
                <div className={styles.calcRow}>
                  <span className={styles.calcLabel}>+ Interest ({paymentPlan})</span>
                  <span className={styles.calcVal}>{quoteMoney(preview.interest)}</span>
                </div>
              )}
              <div className={styles.totalLabel}>Grand total</div>
              <div className={styles.totalValue}>{quoteMoney(grandTotal)}</div>
              <div className={styles.totalFootRow}>
                <div>
                  <div className={styles.totalFootVal}>{quoteMoney(depositTargetPreview)}</div>
                  <div className={styles.totalFootLbl}>Deposit target</div>
                </div>
                {canLogDeposit && Number(amtPaid) > 0 && (
                  <>
                    <div>
                      <div className={styles.totalFootVal}>{quoteMoney(Number(amtPaid))}</div>
                      <div className={styles.totalFootLbl}>Paid now</div>
                    </div>
                    <div>
                      <div className={styles.totalFootVal}>{quoteMoney(balanceAfter)}</div>
                      <div className={styles.totalFootLbl}>Balance</div>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className={styles.card}>
              <div className={styles.cardTitle}>Details</div>
              <div className={styles.field}>
                <label className={styles.label}>Priority</label>
                <select className={styles.select} {...register('priority')} defaultValue="Low">
                  <option value="">Not set</option>
                  {PRIORITIES.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Next action</label>
                <input className={styles.input} placeholder="e.g. Follow up Monday" {...register('nextAction')} />
              </div>
            </div>

            {canLogDeposit && (
              <div className={styles.card}>
                <div className={styles.cardTitle}>Deposit</div>
                <div className={styles.field}>
                  <label className={styles.label}>Amount already paid</label>
                  <input className={styles.input} type="number" step={catalog ? "0.01" : undefined} {...register('amtPaid')} />
                  <p className={styles.hint}>Recorded as a real payment against this lead, same as Log Payment.</p>
                </div>
              </div>
            )}

            <div className={styles.card}>
              <div className={styles.cardTitle}>Notes</div>
              <div className={styles.field}>
                <textarea className={styles.textarea} placeholder="Context, preferences, history…" {...register('notes')} />
              </div>
            </div>
          </div>
        </div>

        {saveError && <p className={styles.err}>{saveError}</p>}
        <div className={styles.actions}>
          <button type="button" className={styles.cancel} onClick={() => navigate(returnTo)}>
            Cancel
          </button>
          <button type="submit" className={styles.save} disabled={createLead.isPending || recognition.checking}>
            {createLead.isPending ? 'Saving…' : 'Save lead'}
          </button>
        </div>
      </form>
    </div>
  );
}

