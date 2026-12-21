"use client";

import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { ArrowLeft, Building2, Check, CircleHelp, Download, UserRound } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { z } from 'zod';
import { useCreateSiteVisit, findDuplicateVisit } from '../hooks/useSiteVisits';
import { canRetryRejectedVisitBooking, isCompanyVisitSlotConflict, recordedClientPool, type BookingClientPool } from '../lib/bookingOutcome';
import { useDownloadSiteVisitFormPdf } from '../hooks/useSiteVisitFormPdf';
import { DayLockedCalendar } from '../components/DayLockedCalendar';
import { useAuthStore } from '@/stores/auth/auth-store';
import { useSessionStore } from '../../../auth/useSessionStore';
import { getSupabaseClient } from '../../../data/client';
import { getDataSource } from '../../../data/source';
import { friendlyError } from '../../../shared/lib/friendlyError';
import { clientKey } from '../../clients/lib/groupClients';
import { DAY_DEFAULT_TIME, dayTimeLabel, fmtLongDate, upcomingDatesForDay } from '../../site-visit-auth/lib/siteVisitAuthLogic';
import { useLeads } from '../../pipeline/hooks/useLeads';
import { ClientRecognition } from '../../pipeline/components/recognition/ClientRecognition';
import type { RecognitionLead } from '../../pipeline/components/recognition/recognition';
import { useRecognitionSearch } from '../../pipeline/components/recognition/useRecognitionSearch';
import { linkedBookingLeadUnchanged, readLinkedBookingLead } from '../lib/linkedBookingLead';
import { bookingSuggestions } from '../lib/bookingRecognition';
import { useAllLeads } from '../../payments/hooks/useLogPayment';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { previewGrandTotal } from '../../pipeline/lib/pipelineLogic';
import { CASH_PLOT_SIZES, cashCatalogPrice, isCashPlotSize } from '../../../shared/lib/plotSizeCatalog';
import { catalogVisitInterest } from '../lib/catalogVisitInterest';
import { VISIT_DESTINATIONS } from '../../../shared/lib/estates';
import type { SiteVisit, PlotType } from '../../../types/domain';
import styles from './AddSiteVisitScreen.module.css';

// Real v1 field set/options, ported verbatim (index.html:16213-16240,
// formSiteVisit()) -- "Interested in buying"/Transport/Purpose are all
// real fixed dropdowns in production, not free text the way this screen
// The selected estate is stored in the existing site field.
const PLOT_PRESETS = ['0.5 Plot (70x50)', '1 Plot (70x100)', '2 Plots (70x100)', '3 Plots (70x100)'] as const;
const PLOT_MORE = 'More — enter number of plots';
const TRANSPORT_OPTIONS = ['Personal Vehicle', 'Company Vehicle'] as const;
const PURPOSE_OPTIONS = ['Viewing', 'Allocation', 'Picking', 'Others'] as const;

function plotValue(preset: string, custom: string): string {
  if (preset !== PLOT_MORE) return preset;
  const n = Number(custom);
  return n > 0 ? `${n} Plot${n === 1 ? '' : 's'} (custom)` : preset;
}

// Real client request: booking a site visit for someone new can also
// create a real pipeline lead in one step, instead of a separate trip to
// Add Lead afterward. "Interested in buying" is only a loose preset here
// (not a real plotType/noPlots picker the way Add Lead has), so this is a
// best-effort read of it -- '0.5 Plot' is the only Half Plot preset, every
// other preset (including the custom "More" field) is a Full-Plot count.
function inferPlotTypeAndCount(preset: string, custom: string): { plotType: PlotType; noPlots: number } {
  if (preset === PLOT_MORE) {
    const n = Number(custom);
    return { plotType: n === 0.5 ? 'Half Plot' : 'Full Plot', noPlots: n > 0 ? n : 1 };
  }
  if (preset.startsWith('0.5')) return { plotType: 'Half Plot', noPlots: 0.5 };
  const match = preset.match(/^(\d+(\.\d+)?)/);
  return { plotType: 'Full Plot', noPlots: match ? Number(match[1]) : 1 };
}

const schema = z.object({
  name: z.string().trim().min(1, 'Required'),
  contact: z.string().trim().min(1, 'Required'),
  site: z.enum(['', ...VISIT_DESTINATIONS]).refine(site => site !== '', 'Choose a visit destination.'),
  visitDate: z.string().min(1, 'Required'),
  visitTime: z.string().optional(),
  people: z.string().optional(),
  transport: z.string().optional(),
  purpose: z.string().optional(),
  pickup: z.string().optional(),
  placeOfWork: z.string().optional(),
  position: z.string().optional(),
  nationality: z.string().optional(),
  accompanied: z.string().optional(),
  discussionSoFar: z.string().optional(),
  keyUnderstanding: z.string().optional(),
  feedbackAfter: z.string().optional(),
  keyNextSteps: z.string().optional(),
});
type FormValues = z.infer<typeof schema>;

// Master Spec 9.1's real weekly schedule (Monday-Saturday 9:00am, Sunday
// 12:00pm) displayed in business-week order, not JS's Sunday-first order.
const DAY_CHIPS: { label: string; dow: number }[] = [
  { label: 'Mon', dow: 1 },
  { label: 'Tue', dow: 2 },
  { label: 'Wed', dow: 3 },
  { label: 'Thu', dow: 4 },
  { label: 'Fri', dow: 5 },
  { label: 'Sat', dow: 6 },
  { label: 'Sun', dow: 0 },
];

export function AddSiteVisitScreen() {
  const searchParams = useSearchParams();
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  // The URL carries only an immutable lead ID. The signed-in, RLS-scoped
  // read supplies the contact fields and commercial owner; stale URL values
  // or loading a broader client list cannot decide ownership.
  const rawLeadId = searchParams?.get('leadId') ?? null;
  const leadId = rawLeadId && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(rawLeadId) ? rawLeadId.toLowerCase() : undefined;
  const invalidLeadId = rawLeadId !== null && !leadId;
  const fromGenericBooking = rawLeadId === null;
  const companyShortcut = fromGenericBooking && searchParams?.get('pool') === 'company';
  const [poolChoice, setPoolChoice] = useState<{ companyShortcut: boolean; pool: BookingClientPool | null } | null>(null);
  const createSiteVisit = useCreateSiteVisit();
  const queryClient = useQueryClient();
  const { data: config } = useConfig();
  const downloadPdf = useDownloadSiteVisitFormPdf();
  const isManager = profile?.role === 'manager';
  const exactLeadKey = ['site-visit-booking-lead', profile?.key, profile?.role, leadId] as const;
  async function readExactLead(signal: AbortSignal) {
    const client = getSupabaseClient();
    if (!client) throw new Error('Site Visits is not connected.');
    return leadId ? readLinkedBookingLead(client, leadId, signal) : null;
  }
  const exactLead = useQuery({
    queryKey: exactLeadKey,
    enabled: !!profile?.key && !!leadId,
    retry: false,
    queryFn: ({ signal }) => readExactLead(signal),
  });
  const companyBookingAccess = useQuery({
    queryKey: ['site-visit-booking-company-access', profile?.key],
    enabled: fromGenericBooking && !!profile && !isManager && !demoMode,
    retry: false,
    queryFn: async () => {
      const client = getSupabaseClient();
      if (!client) throw new Error('Site Visits is not connected.');
      const [view, create] = await Promise.all([
        client.rpc('has_permission', { p_key: 'company_leads.view' }),
        client.rpc('has_permission', { p_key: 'company_leads.create' }),
      ]);
      if (view.error) throw view.error;
      return { view: view.data === true, create: view.data === true && !create.error && create.data === true };
    },
  });
  const canBookCompany = demoMode || isManager || companyBookingAccess.data?.view === true;
  const canCreateCompanyLead = demoMode || isManager || companyBookingAccess.data?.create === true;
  const requestedPool = poolChoice?.companyShortcut === companyShortcut ? poolChoice.pool : companyShortcut ? 'company' : null;
  const newLeadPool = requestedPool === 'company' && !canBookCompany ? null : requestedPool;
  const lookUpGeneric = fromGenericBooking && !!newLeadPool;
  const ownPipelineLeads = useLeads(lookUpGeneric && !isManager);
  const allPipelineLeads = useAllLeads(lookUpGeneric && isManager);
  // Staff search their own and permitted Company Leads, while Managers
  // already read both through Master Pipeline. Reuse the Company Leads
  // cache without starting that redundant third list for Managers.
  const companyLeads = useQuery({
    queryKey: ['companyLeads', profile?.key ?? '', demoMode],
    enabled: lookUpGeneric && !!profile?.key && !isManager && canBookCompany,
    queryFn: () => getDataSource(demoMode).leads.listCompany(),
  });
  const visiblePipelineLeads = useMemo(() => profile?.role === 'manager'
    ? (allPipelineLeads.data ?? [])
    : [...(ownPipelineLeads.data ?? []), ...(canBookCompany ? companyLeads.data ?? [] : [])],
    [profile?.role, allPipelineLeads.data, ownPipelineLeads.data, companyLeads.data, canBookCompany]);
  const leadLookups = !fromGenericBooking ? [exactLead] : isManager ? [allPipelineLeads]
    : [...(demoMode ? [] : [companyBookingAccess]), ownPipelineLeads, ...(canBookCompany ? [companyLeads] : [])];
  const leadsReady = leadLookups.every((query) => query.isSuccess);
  const failedLeadLookups = leadLookups.filter((query) => query.isError);
  const checkingRecognitionRecords = leadLookups.some((query) => query.isFetching);

  const [confirmedVisit, setConfirmedVisit] = useState<SiteVisit | null>(null);
  const confirmationHeading = useRef<HTMLHeadingElement>(null);
  const submissionLock = useRef(false);
  const linkedLeadCheck = useRef<AbortController | null>(null);
  useEffect(() => () => {
    linkedLeadCheck.current?.abort();
    linkedLeadCheck.current = null;
  }, [leadId, profile?.key, profile?.role]);
  const downloadLock = useRef(false);
  const [unverifiedSave, setUnverifiedSave] = useState(false);
  useEffect(() => {
    if (confirmedVisit) confirmationHeading.current?.focus();
  }, [confirmedVisit]);
  const [confirmedLeadId, setConfirmedLeadId] = useState<string | undefined>(undefined);
  const [confirmedNewLeadCreated, setConfirmedNewLeadCreated] = useState(false);
  const [interestPreset, setInterestPreset] = useState<string>(PLOT_PRESETS[1]);
  const [interestCustom, setInterestCustom] = useState('');
  const [catalogQuantity, setCatalogQuantity] = useState('1');
  const [newLeadSelection, setNewLeadSelection] = useState<{ identity: string; pool: BookingClientPool } | null>(null);
  const [recognizedId, setRecognizedId] = useState<string | null>(null);
  const [leadSelection, setLeadSelection] = useState<{ identity: string; id: string } | null>(null);

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const [overriddenVisitId, setOverriddenVisitId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<z.input<typeof schema>, unknown, FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      site: '',
      visitDate: upcomingDatesForDay(today.getDay(), 1)[0],
      visitTime: dayTimeLabel(today.getDay()),
      transport: TRANSPORT_OPTIONS[0],
      purpose: PURPOSE_OPTIONS[0],
      people: '0',
      name: '',
      contact: '',
    },
  });

  useEffect(() => {
    if (!fromGenericBooking) {
      setValue('name', exactLead.data?.name ?? '');
      setValue('contact', exactLead.data?.contact ?? '');
    }
  }, [fromGenericBooking, exactLead.data, setValue]);

  const watchedDate = watch('visitDate');
  const {
    data: myVisits,
    isSuccess: visitsReady,
    isError: visitsFailed,
    isFetching: visitsChecking,
    refetch: refetchVisits,
  } = useQuery({
    // Keep the existing siteVisits invalidation prefix on create/cancel.
    // Duplicate checks need only your visits for the chosen date, not the
    // complete historic register and its private notes.
    queryKey: ['siteVisits', profile?.key, 'booking-date-check', demoMode, watchedDate],
    enabled: !!profile?.key && !!watchedDate && (!fromGenericBooking || lookUpGeneric),
    queryFn: async ({ signal }) => {
      if (demoMode) {
        return (await getDataSource(true).siteVisits.listForAgent(profile!.key)).filter((visit) => visit.visitDate === watchedDate);
      }
      const db = getSupabaseClient();
      if (!db) throw new Error('Site Visits is not connected.');
      const { data, error } = await db.from('site_visits').select('id,name,contact,visit_date,deleted_at')
        .eq('agent_key', profile!.key).eq('visit_date', watchedDate).is('deleted_at', null).abortSignal(signal);
      if (error) throw error;
      return (data ?? []).map((visit) => ({
        id: visit.id as string,
        name: visit.name as string,
        contact: (visit.contact as string | null) ?? '',
        visitDate: visit.visit_date as string,
        deletedAt: visit.deleted_at as string | null,
      }));
    },
  });
  const watchedName = watch('name') || '';
  const watchedContact = watch('contact') || '';
  const identity = watchedName.trim() && watchedContact.trim() ? clientKey(watchedName, watchedContact) : '';
  const addToPipeline = newLeadSelection?.identity === identity && newLeadSelection?.pool === newLeadPool;
  const selectedLeadId = leadSelection?.identity === identity ? leadSelection.id : '';
  function choosePool(pool: BookingClientPool) {
    setPoolChoice({ companyShortcut, pool });
    setNewLeadSelection(null);
    setLeadSelection(null);
    setRecognizedId(null);
    setSaveError(null);
  }
  // The calendar (below) is the real source of truth -- picking a day
  // chip just jumps the calendar to that weekday's nearest date; time is
  // always re-derived from whichever date ends up selected, whichever
  // way it got there (chip or the calendar itself), matching Master Spec
  // 9.1's fixed per-day schedule.
  const selectedDow = watchedDate ? new Date(`${watchedDate}T00:00:00`).getDay() : today.getDay();
  const matchingLeads = useMemo(
    () => fromGenericBooking && watchedName.trim() && watchedContact.trim()
      ? visiblePipelineLeads.filter((lead) => clientKey(lead.name, lead.contact) === clientKey(watchedName, watchedContact))
      : [],
    [fromGenericBooking, visiblePipelineLeads, watchedName, watchedContact]
  );
  const linkedLead = exactLead.data;
  const sourceMatches = matchingLeads.filter((lead) => recordedClientPool(lead.agent, null) === newLeadPool);
  const selectedExistingLead = fromGenericBooking
    ? sourceMatches.find((lead) => lead.id === selectedLeadId)
    : linkedLead;
  const selectedExistingLeadId = selectedExistingLead?.id;
  const recognizedClient = fromGenericBooking && recognizedId && selectedExistingLeadId === recognizedId
    ? selectedExistingLead : null;
  const suggestionOwner = newLeadPool === 'personal' ? profile?.key ?? '' : newLeadPool === 'company' ? 'company' : '';
  // The first suggestion does not have to wait for the broader checks used
  // by submit. Only the verified exact match from those checks can be saved.
  const finalCandidatesReady = leadsReady && !checkingRecognitionRecords;
  const earlySearch = useRecognitionSearch(profile?.key ?? '', profile?.role, suggestionOwner, watchedName,
    fromGenericBooking && !demoMode && !recognizedId && !finalCandidatesReady && !failedLeadLookups.length);
  const recognizedMatches = useMemo(() => bookingSuggestions({
    typedName: watchedName,
    owner: fromGenericBooking ? suggestionOwner : '',
    checked: finalCandidatesReady,
    failed: !!failedLeadLookups.length,
    locked: !!recognizedId,
    checkedRows: visiblePipelineLeads,
    earlyRows: earlySearch.rows,
  }), [fromGenericBooking, finalCandidatesReady, failedLeadLookups.length, recognizedId, visiblePipelineLeads,
    earlySearch.rows, watchedName, suggestionOwner]);
  function selectRecognizedClient(lead: RecognitionLead) {
    if (lead.agent !== suggestionOwner || !lead.contact.trim()) return;
    setValue('name', lead.name, { shouldDirty: true, shouldValidate: true });
    setValue('contact', lead.contact, { shouldDirty: true, shouldValidate: true });
    setLeadSelection({ identity: clientKey(lead.name, lead.contact), id: lead.id });
    setRecognizedId(lead.id);
    setNewLeadSelection(null);
    setOverriddenVisitId(null);
    setSaveError(null);
  }
  useEffect(() => {
    setValue('site', '');
  }, [rawLeadId, setValue]);

  function clearRecognizedClient() {
    setValue('name', '', { shouldDirty: true });
    setValue('contact', '', { shouldDirty: true });
    setLeadSelection(null);
    setRecognizedId(null);
    setNewLeadSelection(null);
    setOverriddenVisitId(null);
  }
  const bookingPool = recordedClientPool(selectedExistingLead?.agent, newLeadPool);
  const mayEnterDetails = fromGenericBooking ? !!newLeadPool : !!linkedLead;
  const linkedLeadIncomplete = !!linkedLead && (!linkedLead.name.trim() || !linkedLead.contact.trim());
  const linkedLeadUnavailable = invalidLeadId || (!!leadId && exactLead.isSuccess && !linkedLead);
  const belongsToAnotherStaff = (owner: string) => owner !== 'company' && owner !== profile?.key;
  const differentStaffOwner = !!selectedExistingLead && belongsToAnotherStaff(selectedExistingLead.agent);
  const catalogSelected = isCashPlotSize(interestPreset);
  const visitInterest = catalogSelected ? catalogVisitInterest(interestPreset, catalogQuantity) : null;
  const newLeadPricing = useMemo(() => {
    if (!config) return null;
    if (isCashPlotSize(interestPreset)) {
      const entry = catalogVisitInterest(interestPreset, catalogQuantity);
      if (!entry) return null;
      const unitPrice = cashCatalogPrice(interestPreset, config);
      const grand = Math.round(unitPrice * entry.quantity * 100) / 100;
      return { disc: 0, listPrice: unitPrice, grand, net: grand, interest: 0 };
    }
    const { plotType, noPlots } = inferPlotTypeAndCount(interestPreset, interestCustom);
    return previewGrandTotal(config, plotType, noPlots, 0, null, 'Full Payment');
  }, [config, interestPreset, interestCustom, catalogQuantity]);

  function pickDay(dow: number) {
    const [nextDate] = upcomingDatesForDay(dow, 1);
    setValue('visitDate', nextDate);
    setValue('visitTime', dayTimeLabel(dow));
    setOverriddenVisitId(null);
  }

  function onDateChange(iso: string) {
    if (!iso) return;
    setValue('visitDate', iso);
    setValue('visitTime', dayTimeLabel(new Date(`${iso}T00:00:00`).getDay()));
    setOverriddenVisitId(null);
  }

  const duplicate = useMemo(
    () => (watchedName.trim() && watchedContact.trim() && watchedDate ? findDuplicateVisit(myVisits ?? [], watchedName, watchedContact, watchedDate) : null),
    [myVisits, watchedName, watchedContact, watchedDate]
  );
  const duplicateOverride = !!duplicate && duplicate.id === overriddenVisitId;
  const busy = isSubmitting || createSiteVisit.isPending;
  const canCheckBooking = (!recognizedId || (!!recognizedClient && finalCandidatesReady)) && !linkedLeadUnavailable && !linkedLeadIncomplete && !differentStaffOwner && leadsReady && visitsReady;
  const hasLookupError = !!failedLeadLookups.length || visitsFailed;
  const checkingLookup = visitsChecking || leadLookups.some((query) => query.isFetching);
  // Master Spec 9.3: "Prefill client from Pipeline where possible; allow
  // new client only with explicit confirmation." A prefilled link from
  // Pipeline's own "Log a visit" action always matches (it came from a
  // real lead); this only surfaces once someone types a name/contact by
  // hand that doesn't match anyone on file -- a heads-up, not a hard
  // block, same weight as AddLeadScreen's own duplicate-client hint.
  const isKnownClient = useMemo(() => {
    if (!watchedName.trim() || !watchedContact.trim()) return true;
    if (!fromGenericBooking) return true;
    return matchingLeads.length > 0;
  }, [matchingLeads.length, watchedName, watchedContact, fromGenericBooking]);

  async function onSubmit(values: FormValues) {
    if (submissionLock.current || unverifiedSave) return;
    setSaveError(null);
    // The source choice can remain in state after the client details change.
    // Only a booking with no matching lead may create a new pipeline record.
    const creatingNewLead = addToPipeline && fromGenericBooking && !isKnownClient;
    if (!canCheckBooking) {
      setSaveError('Could not verify existing visits and pipeline records. Wait for the checks before submitting.');
      return;
    }
    if (leadId && (!linkedLead || clientKey(linkedLead.name, linkedLead.contact) !== clientKey(values.name, values.contact))) {
      setSaveError('This visit no longer matches the selected pipeline record. Return to that client and start the booking again.');
      return;
    }
    if (!bookingPool || (matchingLeads.length > 0 && !selectedExistingLeadId)) {
      setSaveError(matchingLeads.length
        ? sourceMatches.length ? 'Choose the exact pipeline record before saving this visit.' : 'Select the booking type that matches the existing client record.'
        : 'Choose where this client belongs before saving this visit.');
      return;
    }
    if (!selectedExistingLeadId && bookingPool === 'company' && !canBookCompany) {
      setSaveError('Company Leads access is required. Ask Management to review your access.');
      return;
    }
    if (creatingNewLead && bookingPool === 'company' && !canCreateCompanyLead) {
      setSaveError('Company Leads creation access is required. Choose a personal lead or ask Management to grant access.');
      return;
    }
    if (catalogSelected && !visitInterest) {
      setSaveError('Enter a whole number of plots.');
      return;
    }
    if (creatingNewLead && !config) {
      setSaveError('Pricing settings are still loading. Wait a moment before adding this client to your pipeline.');
      return;
    }
    if (duplicate && !(isManager && duplicateOverride)) return;
    submissionLock.current = true;
    try {
      if (leadId && linkedLead) {
        // The booking can sit open while another staff member updates the lead.
        // Re-read the exact RLS-visible record before making any booking request.
        const controller = new AbortController();
        linkedLeadCheck.current = controller;
        const deadline = window.setTimeout(() => controller.abort(), 8000);
        try {
          const fresh = await readExactLead(controller.signal);
          if (linkedLeadCheck.current !== controller) return;
          if (controller.signal.aborted) throw new Error('Lead verification timed out.');
          const activeProfile = useAuthStore.getState().profile;
          if (!activeProfile?.active || activeProfile.key !== profile?.key || activeProfile.role !== profile?.role) return;
          if (!linkedBookingLeadUnchanged(linkedLead, fresh) ||
              (fresh && (values.name.trim() !== fresh.name.trim() || values.contact.trim() !== fresh.contact.trim()))) {
            queryClient.setQueryData(exactLeadKey, fresh);
            if (fresh) {
              setValue('name', fresh.name);
              setValue('contact', fresh.contact);
            }
            setOverriddenVisitId(null);
            setSaveError(fresh
              ? 'The linked client details changed. Review the updated details before submitting again. No visit was saved.'
              : 'The linked client record is no longer available. No visit was saved.');
            return;
          }
        } catch {
          if (linkedLeadCheck.current === controller) {
            setSaveError('Could not verify the latest linked client details. No visit was saved. Try again.');
          }
          return;
        } finally {
          window.clearTimeout(deadline);
          if (linkedLeadCheck.current === controller) linkedLeadCheck.current = null;
        }
      }
      // The server commits a new lead and visit in one transaction, using
      // the selected pool. Existing clients must choose the exact deal.
      let newLead;
      if (creatingNewLead && config && bookingPool !== 'unlinked') {
        const legacy = catalogSelected ? null : inferPlotTypeAndCount(interestPreset, interestCustom);
        const plotType = catalogSelected ? CASH_PLOT_SIZES[interestPreset].label : legacy!.plotType;
        const noPlots = catalogSelected ? visitInterest!.quantity : legacy!.noPlots;
        const pricing = newLeadPricing;
        if (!pricing) throw new Error('The current plot price could not be verified.');

        newLead = { pool: bookingPool, plotType, noPlots, unitPrice: pricing.listPrice,
          discount: pricing.disc, netTotal: pricing.net, grandTotal: pricing.grand };
      }
      const rec = await createSiteVisit.mutateAsync({
        ...values,
        plot: visitInterest?.plot ?? plotValue(interestPreset, interestCustom),
        people: values.people ? Number(values.people) : undefined,
        leadId: selectedExistingLeadId,
        clientPool: bookingPool,
        newLead,
        allowDuplicate: isManager && duplicateOverride,
      });
      // Master Spec 9.3: "Show confirmation with date, time, client and
      // logistics" -- stays on this screen with a summary rather than
      // immediately navigating away, so the confirmation is actually seen.
      setConfirmedLeadId(rec.leadId ?? undefined);
      setConfirmedNewLeadCreated(Boolean(newLead));
      setConfirmedVisit(rec);
    } catch (e) {
      if (isCompanyVisitSlotConflict(e)) {
        setSaveError('This Company Lead already has a visit at that estate and time. Check Site Visits or choose a different slot.');
      } else if (canRetryRejectedVisitBooking(e)) {
        setSaveError(friendlyError(e, 'The request was not saved. Check the details and try again.'));
      } else {
        setUnverifiedSave(true);
        void queryClient.invalidateQueries({ queryKey: ['siteVisits', profile?.key] });
        void queryClient.invalidateQueries({ queryKey: ['siteVisitsAll'] });
        setSaveError('Palmstead could not verify whether this request was saved. Check your Site Visits list before submitting again.');
      }
    } finally {
      submissionLock.current = false;
    }
  }

  if (confirmedVisit) {
    return (
      <div className={styles.wrap}>
        <div className={styles.confirmCard}>
          <div className={styles.confirmCheck}><Check className="size-6" aria-hidden="true" /></div>
          <h1 className={styles.title} tabIndex={-1} ref={confirmationHeading}>Visit request saved</h1>
          <p className={styles.sub}>
            {confirmedVisit.name} · {fmtLongDate(confirmedVisit.visitDate)} {confirmedVisit.visitTime ? `at ${confirmedVisit.visitTime}` : ''} · {confirmedVisit.site}
          </p>
          <p className={styles.confirmNote}>
            {confirmedVisit.status.toLowerCase() === 'pending' ? 'This request is awaiting confirmation.' : 'Open the visit record to check its current status.'}
            {' '}Saving does not confirm SMS delivery.
          </p>
          {confirmedVisit.plot && <p className={styles.confirmNote}>Plot interest: {confirmedVisit.plot}</p>}
          {confirmedNewLeadCreated && confirmedLeadId && (
            <p className={styles.confirmNote}>{confirmedVisit.name.split(' ')[0]} was added to {confirmedVisit.clientPool === 'company' ? 'Company Leads' : 'your personal pipeline'} and linked to this visit.</p>
          )}
          {confirmedLeadId && !confirmedNewLeadCreated && (
            <p className={styles.confirmNote}>Linked to the existing {confirmedVisit.clientPool === 'company' ? 'Company Leads' : 'staff pipeline'} record.</p>
          )}
          {!confirmedLeadId && <p className={styles.confirmNote}>{confirmedVisit.clientPool === 'company'
            ? 'Filed under Company Leads. You are recorded as the person who logged the visit, not as the client owner.'
            : confirmedVisit.clientPool === 'personal' ? 'Filed as a personal-client visit. No pipeline record was created.'
              : 'No client owner was assigned and no pipeline record was created.'}</p>}
          <button type="button" className={styles.pdfBtn} disabled={downloadPdf.isPending} onClick={() => {
            if (downloadLock.current) return;
            downloadLock.current = true;
            void downloadPdf.mutateAsync(confirmedVisit).catch(() => {}).finally(() => { downloadLock.current = false; });
          }}>
            {downloadPdf.isPending ? 'Preparing PDF…' : (<span className="inline-flex items-center gap-1"><Download className="size-4" aria-hidden="true" /> Download request form (PDF)</span>)}
          </button>
          {downloadPdf.isError && <p className={styles.err} role="alert">Could not download the request form. Try again.</p>}
          {downloadPdf.isSuccess && <p className={styles.confirmNote} role="status">Request form sent to your browser for download.</p>}
          <div className={styles.actions}>
            <button type="button" className={styles.cancel} onClick={() => {
              reset({
                site: '',
                visitDate: upcomingDatesForDay(today.getDay(), 1)[0],
                visitTime: dayTimeLabel(today.getDay()),
                transport: TRANSPORT_OPTIONS[0],
                purpose: PURPOSE_OPTIONS[0],
                people: '0',
                name: linkedLead?.name ?? '',
                contact: linkedLead?.contact ?? '',
              });
              setInterestPreset(PLOT_PRESETS[1]);
              setInterestCustom('');
              setCatalogQuantity('1');
              setPoolChoice(null);
              setNewLeadSelection(null);
              setLeadSelection(null);
              setRecognizedId(null);
              setOverriddenVisitId(null);
              downloadPdf.reset();
              setConfirmedVisit(null);
            }}>Log another</button>
            <Link className={styles.save} href={confirmedLeadId ? `/dashboard/${confirmedVisit.clientPool === 'company' ? 'company-leads' : 'pipeline'}/${confirmedLeadId}` : '/dashboard/site-visits'}>
              Done
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const backTo = linkedLead ? `/dashboard/${linkedLead.agent === 'company' ? 'company-leads' : 'pipeline'}/${linkedLead.id}` : '/dashboard/site-visits';

  return (
    <div className={styles.wrap}>
      {/* Real user complaint: no visible way back until the Cancel button
          at the very bottom of this long form. Same destination Cancel
          uses, surfaced immediately at the top too. */}
      {!busy && <Link href={backTo} className={styles.backLink}>
        <ArrowLeft className="size-4" aria-hidden="true" /> Back
      </Link>}
      <h1 className={styles.title}>Log a site visit</h1>
      <p className={styles.sub}>Your name is recorded as the person logging the visit. The client source determines where the visit and its costs are reported.</p>
      {linkedLeadUnavailable && <p role="alert" className={styles.err}>This pipeline record is not available. Return to Site Visits or open the booking from a client record you can access.</p>}
      {linkedLeadIncomplete && <p role="alert" className={styles.err}>The selected lead needs a client name and contact. Update the lead before booking.</p>}
      {differentStaffOwner && <p role="alert" className={styles.err}>This client is in another staff member’s pipeline. That staff member can book against their record.</p>}
      <form onSubmit={handleSubmit(onSubmit)} aria-busy={busy}>
        <fieldset className={styles.fields} disabled={busy || unverifiedSave}>
        {fromGenericBooking && <fieldset className={styles.poolChoice}>
          <legend>1. Booking type</legend>
          <p className={styles.poolHint}>Choose who the visit is for before entering client details.</p>
          <div className={styles.poolOptions}>
            <label className={styles.poolOption} data-selected={newLeadPool === 'personal'}>
              <input type="radio" name="newLeadPool" checked={newLeadPool === 'personal'} onChange={() => choosePool('personal')} />
              <UserRound size={17} aria-hidden="true" />
              <span><strong>Personal client</strong><small>Report under your own pipeline</small></span>
            </label>
            <label className={styles.poolOption} data-selected={newLeadPool === 'company'} data-disabled={!canBookCompany}>
              <input type="radio" name="newLeadPool" checked={newLeadPool === 'company'} disabled={!canBookCompany} onChange={() => choosePool('company')} />
              <Building2 size={17} aria-hidden="true" />
              <span><strong>Company client</strong><small>{canBookCompany ? 'Report separately from your personal clients and costs' : companyBookingAccess.isFetching ? 'Checking Company Leads access…' : 'Company Leads access required'}</small></span>
            </label>
            <label className={styles.poolOption} data-selected={newLeadPool === 'unlinked'}>
              <input type="radio" name="newLeadPool" checked={newLeadPool === 'unlinked'} onChange={() => choosePool('unlinked')} />
              <CircleHelp size={17} aria-hidden="true" />
              <span><strong>Not assigned</strong><small>Neither pipeline; you can link it later</small></span>
            </label>
          </div>
          {!canBookCompany && companyBookingAccess.isError && <p className={styles.poolHint} role="alert">Could not check Company Leads access. <button type="button" className={styles.cancel} onClick={() => void companyBookingAccess.refetch()}>Retry access check</button></p>}
          {!canBookCompany && companyShortcut && companyBookingAccess.isSuccess && <p className={styles.poolHint} role="alert">This shortcut requires Company Leads access. Ask Management to review your access, or select another booking type.</p>}
        </fieldset>}
        {linkedLead && <div className={styles.verifiedPool} role="status">
          <strong>Booking type: {linkedLead.agent === 'company' ? 'Company client' : 'Personal client'}</strong>
          <div>Linked to an existing {linkedLead.agent === 'company' ? 'Company Leads' : 'staff pipeline'} record. This visit will keep that client’s ownership.</div>
        </div>}
        {mayEnterDetails && <div className={styles.grid}>
          <div className={styles.mainCol}>
            <div className={styles.section} style={{ marginTop: 0 }}>
              Client details
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="site-visit-name">Full name *</label>
              <input id="site-visit-name" className={styles.input} aria-invalid={!!errors.name} aria-describedby={errors.name ? 'site-visit-name-error' : undefined} readOnly={!fromGenericBooking || !!recognizedId} placeholder="e.g. Kwame Mensah" {...register('name')} />
              {errors.name && <div id="site-visit-name-error" className={styles.err}>{errors.name.message}</div>}
              <ClientRecognition matches={recognizedMatches} onPick={selectRecognizedClient} />
              {!recognizedId && !recognizedMatches.length && earlySearch.checking &&
                <p className={styles.sub} role="status">Looking for matches…</p>}
              {recognizedId && <p className={styles.sub} role="status">{
                recognizedClient && finalCandidatesReady ? 'Using this pipeline record.'
                  : failedLeadLookups.length || finalCandidatesReady ? 'This selected record could not be verified.'
                  : 'Verifying this client before booking…'
              } <button type="button" className={styles.cancel} onClick={clearRecognizedClient}>Change client</button></p>}
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="site-visit-contact">Contact *</label>
              <input id="site-visit-contact" className={styles.input} type="tel" aria-invalid={!!errors.contact} aria-describedby={errors.contact ? 'site-visit-contact-error' : undefined} readOnly={!fromGenericBooking || !!recognizedId} placeholder="e.g. 0244 000 000" {...register('contact')} />
              {errors.contact && <div id="site-visit-contact-error" className={styles.err}>{errors.contact.message}</div>}
            </div>
            {matchingLeads.length > 0 && sourceMatches.length === 0 && <p className={styles.newClientNote} role="status">This name and number match an existing record in a different client source. Select the correct booking type or open that client’s record to book.</p>}
            {!recognizedClient && sourceMatches.length > 0 && (
              <div className={styles.field}>
                <label className={styles.label} htmlFor="site-visit-lead-link">Choose the pipeline record for this visit *</label>
                <select id="site-visit-lead-link" className={styles.select} value={selectedExistingLeadId ?? ''}
                  onChange={(event) => setLeadSelection({ identity, id: event.target.value })} required>
                  <option value="">Select a record</option>
                  {sourceMatches.map((lead) => (
                    <option key={lead.id} value={lead.id} disabled={belongsToAnotherStaff(lead.agent)}>
                      {lead.agent === 'company' ? 'Company Leads' : belongsToAnotherStaff(lead.agent) ? 'Another staff member’s pipeline' : 'Your staff pipeline'} · {lead.plotType} · {lead.stage} · {lead.date}
                    </option>
                  ))}
                </select>
                <p className={styles.sub}>{sourceMatches.every((lead) => belongsToAnotherStaff(lead.agent)) ? 'These matches belong to another staff member. Ask the owner to book against their own pipeline record.' : 'Check the client’s pipeline before linking the visit. The selected record controls how the visit is reported.'}</p>
              </div>
            )}
            {leadsReady && !isKnownClient && (
              <>
                {(newLeadPool === 'personal' || (newLeadPool === 'company' && canCreateCompanyLead)) && <>
                  <label className={styles.dupOverrideRow}>
                    <input type="checkbox" checked={addToPipeline} onChange={(e) => setNewLeadSelection(e.target.checked ? { identity, pool: newLeadPool } : null)} />
                    Add {watchedName.trim().split(' ')[0] || 'this client'} to {newLeadPool === 'company' ? 'Company Leads' : 'my personal pipeline'} and link this visit
                  </label>
                  {addToPipeline && <p className={styles.sub}>{newLeadPricing ? `Opening quote: GHS ${newLeadPricing.grand.toLocaleString('en-GH', { minimumFractionDigits: 2 })} after GHS ${newLeadPricing.disc.toLocaleString('en-GH', { minimumFractionDigits: 2 })} standard discount. No payment is recorded.` : 'Loading the current plot price.'}</p>}
                </>}
                <p className={styles.poolHint}>A booking can be recorded under its selected client source without creating a pipeline record.</p>
              </>
            )}
            <div className={styles.field}>
              <label className={styles.label} htmlFor="site-visit-pickup">Pick-up location</label>
              <input id="site-visit-pickup" className={styles.input} placeholder="e.g. Tsopoli junction" {...register('pickup')} />
            </div>
            <div className={styles.grid2}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="site-visit-placeOfWork">Place of work</label>
                <input id="site-visit-placeOfWork" className={styles.input} placeholder="e.g. Ministry of Health" {...register('placeOfWork')} />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="site-visit-position">Position</label>
                <input id="site-visit-position" className={styles.input} placeholder="e.g. Nurse" {...register('position')} />
              </div>
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="site-visit-nationality">Nationality</label>
              <input id="site-visit-nationality" className={styles.input} placeholder="e.g. Ghanaian" {...register('nationality')} />
            </div>

            <div className={styles.section}>Interested in buying</div>
            <div className={styles.field}>
              <select aria-label="Plot of interest" className={styles.select} value={interestPreset} onChange={(e) => setInterestPreset(e.target.value)}>
                {PLOT_PRESETS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
                {Object.entries(CASH_PLOT_SIZES).map(([key, size]) => <option key={key} value={key}>{size.label}</option>)}
                <option value={PLOT_MORE}>{PLOT_MORE}</option>
              </select>
            </div>
            {catalogSelected && <div className={styles.field}>
              <label className={styles.label} htmlFor="catalog-visit-quantity">Preferred number of plots</label>
              <input id="catalog-visit-quantity" className={styles.input} type="number" min={1} step={1} required value={catalogQuantity}
                onChange={(e) => setCatalogQuantity(e.target.value)} />
              <p className={styles.sub}>{config ? `Cash list price: GH₵${cashCatalogPrice(interestPreset, config).toLocaleString('en-GH')} per plot. ` : ''}Booking does not reserve a plot.</p>
            </div>}
            {interestPreset === PLOT_MORE && (
              <div className={styles.field}>
                <label className={styles.label} htmlFor="site-visit-plot-count">Preferred number of plots</label>
                <input id="site-visit-plot-count" className={styles.input} type="number" min={0.5} step={0.5} placeholder="e.g. 5" value={interestCustom} onChange={(e) => setInterestCustom(e.target.value)} />
              </div>
            )}

            <div className={styles.section}>Visit preferences</div>
            <div className={styles.grid2}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="site-visit-transport">Mode of transportation</label>
                <select id="site-visit-transport" className={styles.select} {...register('transport')}>
                  {TRANSPORT_OPTIONS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="site-visit-purpose">Purpose of visit</label>
                <select id="site-visit-purpose" className={styles.select} {...register('purpose')}>
                  {PURPOSE_OPTIONS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="site-visit-site">Visit destination</label>
              <select id="site-visit-site" className={styles.select} aria-required="true" aria-invalid={Boolean(errors.site)} aria-describedby={errors.site ? 'site-visit-site-error' : undefined} {...register('site')}>
                <option value="" disabled>Choose a visit destination</option>
                {VISIT_DESTINATIONS.map(destination => <option key={destination} value={destination}>{destination}</option>)}
              </select>
              {errors.site && <div id="site-visit-site-error" role="alert" className={styles.err}>{errors.site.message}</div>}
            </div>

            <div className={styles.field}>
              <p className={styles.label}>Site visit day — Monday to Saturday 9:00am, Sunday 12:00pm</p>
              <div className={styles.dayChipRow}>
                {DAY_CHIPS.map((d) => (
                  <button key={d.dow} type="button" aria-pressed={selectedDow === d.dow} className={`${styles.dayChip} ${selectedDow === d.dow ? styles.dayChipOn : ''}`} onClick={() => pickDay(d.dow)}>
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
            <div className={styles.grid2}>
              <div className={styles.field}>
                <p className={styles.label}>Exact date *</p>
                <DayLockedCalendar value={watchedDate} allowedDow={selectedDow} minIso={todayIso} onChange={onDateChange} />
                {errors.visitDate && <div className={styles.err}>{errors.visitDate.message}</div>}
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="site-visit-time">Time (fixed by day)</label>
                <input id="site-visit-time" className={styles.input} value={DAY_DEFAULT_TIME[selectedDow]} disabled readOnly />
              </div>
            </div>

            {duplicate && (
              <div className={styles.dupWarning}>
                <p>
                  {watchedName} already has a visit logged for {fmtLongDate(watchedDate)}. Prevent duplicate bookings unless Management explicitly allows it.
                </p>
                {isManager ? (
                  <label className={styles.dupOverrideRow}>
                    <input type="checkbox" checked={duplicateOverride} onChange={(e) => setOverriddenVisitId(e.target.checked ? duplicate.id : null)} />
                    Book anyway
                  </label>
                ) : (
                  <p className={styles.dupNote}>Ask a manager if this visit genuinely needs to be booked again.</p>
                )}
              </div>
            )}
          </div>

          <div className={styles.sideCol}>
            <div className={styles.section} style={{ marginTop: 0 }}>
              Accompaniment
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="site-visit-people">No. of client accompaniment</label>
              <input id="site-visit-people" className={styles.input} type="number" min={0} placeholder="0" {...register('people')} />
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="site-visit-accompanied">Who is accompanying?</label>
              <input id="site-visit-accompanied" className={styles.input} placeholder="e.g. Spouse, Relative — leave blank if none" {...register('accompanied')} />
            </div>

            <div className={styles.section}>Notes (optional — can fill now or after the visit)</div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="site-visit-discussionSoFar">Discussion so far</label>
              <textarea id="site-visit-discussionSoFar" className={styles.textarea} placeholder="What's been discussed with the client so far" {...register('discussionSoFar')} />
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="site-visit-keyUnderstanding">Key understanding about client</label>
              <textarea id="site-visit-keyUnderstanding" className={styles.textarea} placeholder="What matters most to them, budget, timeline" {...register('keyUnderstanding')} />
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="site-visit-feedbackAfter">Feedback after site visit</label>
              <textarea id="site-visit-feedbackAfter" className={styles.textarea} placeholder="How the visit actually went" {...register('feedbackAfter')} />
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="site-visit-keyNextSteps">Key next steps</label>
              <textarea id="site-visit-keyNextSteps" className={styles.textarea} placeholder="What happens next with this client" {...register('keyNextSteps')} />
            </div>
          </div>
        </div>}

        </fieldset>
        {saveError && <p className={styles.err} role="alert">{saveError}</p>}
        {(!fromGenericBooking || mayEnterDetails) && !unverifiedSave && !canCheckBooking && !linkedLeadUnavailable && !linkedLeadIncomplete && !differentStaffOwner && (hasLookupError ? (
          <div className={styles.err} role="alert">
            Could not check for existing visits or matching pipeline records.
            <button type="button" className={styles.cancel} disabled={checkingLookup} onClick={() => {
              if (visitsFailed) void refetchVisits();
              for (const lookup of failedLeadLookups) void lookup.refetch();
            }}>{checkingLookup ? 'Checking…' : 'Retry checks'}</button>
          </div>
        ) : <p className={styles.confirmNote} role="status">Checking existing visits and pipeline records…</p>)}
        {busy && <p className={styles.confirmNote} role="status">{leadId && !createSiteVisit.isPending ? 'Checking the linked client before saving…' : 'Saving your site visit request…'}</p>}
        <div className={styles.actions}>
          {unverifiedSave ? (
            <Link href="/dashboard/site-visits" className={styles.save}>Check Site Visits</Link>
          ) : <>
            {!busy && <Link href={backTo} className={styles.cancel}>Cancel</Link>}
            <button type="submit" className={styles.save} disabled={busy || !canCheckBooking || !bookingPool || (matchingLeads.length > 0 && !selectedExistingLeadId) || (!!duplicate && !(isManager && duplicateOverride))}>
              {busy ? 'Saving…' : 'Submit request'}
            </button>
          </>}
        </div>
      </form>
    </div>
  );
}

