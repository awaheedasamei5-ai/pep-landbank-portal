"use client";
import { visitClientPool, visitClientPoolLabels } from '../../site-visits/lib/visitClientPool';

import { useId, useRef, useState } from 'react';
import { ArrowLeft, Calendar, CircleCheck, Download, X } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { SiteVisit, WeeklyVisitForm } from '../../../types/domain';
import { accompaniedText, allowedDayIsos, authorizationCalendarDate, authorizationStageLabel, COST_ROWS, costTotal, currentWeekStartIso, fmtLongDate, shiftAuthorizationDate, weekRangeLabel } from '../lib/siteVisitAuthLogic';
import { useApproveWeeklyVisitEstimate, useCanViewSiteVisitAuth, useFinalizeWeeklyVisitForm, useSaveWeeklyVisitCosts, useStartWeeklyVisitForm, useSubmitWeeklyVisitActual, useWeeklyVisitForm, useWeekSiteVisits } from '../hooks/useSiteVisitAuth';
import { VisitCancellationConflict } from '../../site-visits/lib/cancelVisit';
import { canRetryRejectedVisitBooking, isCompanyVisitSlotConflict } from '../../site-visits/lib/bookingOutcome';
import { canRescheduleVisit, isSameVisitSlot, siteVisitClockValue, VisitRescheduleConflict, visitScheduleSnapshot, type VisitScheduleSnapshot } from '../../site-visits/lib/rescheduleVisit';
import { useCancelSiteVisit, useRescheduleSiteVisit } from '../../site-visits/hooks/useSiteVisits';
import { useDownloadSiteVisitAuthPdf } from '../hooks/useSiteVisitAuthPdf';
import { useSessionStore } from '../../../auth/useSessionStore';
import { friendlyError } from '../../../shared/lib/friendlyError';
import styles from './SiteVisitAuthScreen.module.css';

const costGhs = (amount: number) => `GHS ${new Intl.NumberFormat('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)}`;

// Real user ask (2026-09-11): "note that u havent copied(duplicate) the
// banner app from v1 and paste and merge into this version, same as
// site visit authorization." Literal port of web-next's own
// SiteVisitAuthScreen.tsx -- the real "weekly_visit_forms" table's own
// UI (Site Visit Authorization's Logistics half; the other half, Site
// Visit Experience, already shipped as SveManagementScreen). One form
// per (week, day), created on demand, matching v1's own
// apiLoadOrCreateWeeklyVisitForm exactly. Keep the return link within the
// current Site Visits workspace rather than the retired V1 Office hub.
export function SiteVisitAuthScreen() {
  const canView = useCanViewSiteVisitAuth();
  const profile = useSessionStore((s) => s.profile);
  const params = useSearchParams();
  const requested = authorizationCalendarDate(params.get('date'));
  const initialView = params.get('section') === 'costs' ? 'costs' : 'bookings';
  const routeKey = `${requested?.day ?? ''}:${initialView}`;
  const [selection, setSelection] = useState<{ routeKey: string; weekStart: string; day: string | null } | null>(null);
  const current = selection?.routeKey === routeKey ? selection : null;
  const weekStart = current?.weekStart ?? requested?.weekStart ?? currentWeekStartIso();
  const selectedDay = current ? current.day : requested?.day;
  function jumpToDate(value: string) {
    const date = authorizationCalendarDate(value);
    if (date) { setVisitNotice(null); setSelection({ routeKey, ...date }); }
  }

  const days = allowedDayIsos(weekStart);
  const { data: weekVisits, isLoading: visitsLoading, isFetching: visitsFetching, error: visitsError, refetch: retryVisits } = useWeekSiteVisits(weekStart);
  const datesWithVisits = new Map<string, SiteVisit[]>();
  for (const visit of weekVisits ?? []) {
    const day = datesWithVisits.get(visit.visitDate);
    if (day) day.push(visit);
    else datesWithVisits.set(visit.visitDate, [visit]);
  }
  const activeDay = selectedDay && days.includes(selectedDay) ? selectedDay : days.find((day) => datesWithVisits.has(day)) ?? days[0] ?? weekStart;

  const { data: form, isLoading: formLoading, isFetching: formFetching, error: formError, refetch: retryForm } =
    useWeeklyVisitForm(weekStart, activeDay, !!selectedDay || !!weekVisits);
  const startForm = useStartWeeklyVisitForm();
  const [startError, setStartError] = useState<{ date: string; text: string } | null>(null);
  const [visitNotice, setVisitNotice] = useState<{ date: string; text: string; error: boolean } | null>(null);
  const visits = datesWithVisits.get(activeDay) ?? [];
  const authoritative = !visitsLoading && !formLoading && !visitsError && !formError && !!weekVisits;
  const actionable = authoritative && !visitsFetching && !formFetching;
  const showVisitNotice = (text: string, error = false) => setVisitNotice({ date: activeDay, text, error });

  if (!canView) {
    return (
      <div className={styles.wrap}>
        <h1 className={styles.title}>Site Visit Authorization</h1>
        <p className={styles.sub}>Sign in to view the company site visit schedule.</p>
      </div>
    );
  }

  function shiftWeek(deltaDays: number) {
    setVisitNotice(null);
    setSelection({ routeKey, weekStart: shiftAuthorizationDate(weekStart, deltaDays), day: null });
  }

  return (
    <div className={styles.wrap}>
      <Link href="/dashboard/site-visits" className={styles.returnLink}><ArrowLeft size={16} aria-hidden="true" /> Back to Site Visits</Link>
      <h1 className={styles.title}>Site Visit Authorization</h1>
      <p className={styles.sub}>Pick a day, estimate and reconcile that day&apos;s site-visit costs, then get Management&apos;s approval.</p>
      {profile?.role === 'manager' && <Link className={styles.reviewLink} href="/dashboard/site-visit-authorization/review">Open Management cost review →</Link>}

      <div className={styles.weekCard}>
        <div className={styles.weekTop}>
          <div className={styles.weekNav}>
            <button type="button" className={styles.navBtn} onClick={() => shiftWeek(-7)} aria-label="Previous week">
              ‹
            </button>
            <div>
              <div className={styles.weekLabel}>{weekRangeLabel(weekStart)}</div>
              <div className={styles.weekSub}>Week of {weekStart}</div>
            </div>
            <button type="button" className={styles.navBtn} onClick={() => shiftWeek(7)} aria-label="Next week">
              ›
            </button>
          </div>
          {authoritative && form && <span className={`${styles.statusTag} ${form.status === 'Finalized' && form.actualSubmittedAt ? styles.statusOk : styles.statusWarn}`}>
            {authorizationStageLabel(form)}
          </span>}
        </div>
        <div className={styles.dayRow}>
          {days.map((iso) => {
            const count = !visitsError ? datesWithVisits.get(iso)?.length ?? 0 : 0;
            const day = new Date(`${iso}T00:00:00Z`);
            const label = day.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
            const dayNum = day.getUTCDate();
            return (
              <button key={iso} type="button" className={`${styles.dayChip} ${iso === activeDay ? styles.dayChipOn : ''}`} aria-pressed={iso === activeDay} onClick={() => jumpToDate(iso)}>
                {label} {dayNum}
                {count ? ` · ${count}` : ''}
              </button>
            );
          })}
        </div>
        <label className={styles.fieldHint}>
          Jump to booking date
          <input className={styles.input} type="date" value={activeDay}
            onChange={(event) => jumpToDate(event.target.value)} />
        </label>
      </div>

      {(formLoading || visitsLoading) && <p role="status" className={styles.emptyMsg}>Loading authorization…</p>}
      {visitsError && <p role="alert" className={styles.errorMsg}>Could not verify this week&apos;s visits. <button type="button" onClick={() => void retryVisits()}>Try again</button></p>}
      {formError && <p role="alert" className={styles.errorMsg}>Could not verify this day&apos;s authorization. <button type="button" onClick={() => void retryForm()}>Try again</button></p>}
      {visitNotice && (visitNotice.date === activeDay || visitNotice.error) &&
        (visitNotice.error ? <p role="alert" className={styles.errorMsg}>{visitNotice.text}</p> : <ActionSuccess>{visitNotice.text}</ActionSuccess>)}
      {authoritative && !form && <section className={styles.weekCard} aria-label="Authorization not started">
        <div className={styles.sectitle}>No cost authorization started for {fmtLongDate(activeDay)}</div>
        <p className={styles.sectionIntro}>{visits.length === 0
          ? 'No visits are booked for this day. Choose a booked day to prepare an estimate.'
          : `${visits.length} visit${visits.length === 1 ? ' is' : 's are'} booked. Start one shared authorization form for the day before entering an estimate.`}</p>
        {visits.length > 0 && <button type="button" className={styles.finalizeBtn} disabled={startForm.isPending || !actionable}
          onClick={() => { setStartError(null); void startForm.mutateAsync({ weekStart, visitDate: activeDay }).catch((cause) => setStartError({ date: activeDay, text: friendlyError(cause, 'Could not start cost authorization') })); }}>
          {startForm.isPending ? 'Starting…' : 'Start cost authorization'}
        </button>}
        {startError?.date === activeDay && <p role="alert" className={styles.errorMsg}>{startError.text}</p>}
        {visits.length > 0 && <div className={styles.visitList}>{visits.map((visit) =>
          <VisitCard key={visit.id} visit={visit} canCancel onConfirmed={showVisitNotice} />
        )}</div>}
      </section>}
      {form && <div hidden={!authoritative}>
        <FormBody key={`${profile?.key}:${profile?.role}:${routeKey}:${activeDay}:${form.id}`} form={form} visits={visits} activeDay={activeDay}
          initialView={initialView} ready={actionable} isManager={profile?.role === 'manager'} onVisitAction={showVisitNotice} />
      </div>}
    </div>
  );
}

function ActionSuccess({ children }: { children: string }) {
  return <p role="status" className={styles.success}><CircleCheck size={18} aria-hidden="true" />{children}</p>;
}

function FormBody({ form, visits, activeDay, isManager, ready, initialView, onVisitAction }: {
  form: WeeklyVisitForm; visits: SiteVisit[]; activeDay: string; isManager: boolean; ready: boolean;
  initialView: 'bookings' | 'costs'; onVisitAction: (text: string, error?: boolean) => void;
}) {
  const saveCosts = useSaveWeeklyVisitCosts();
  const approveEstimate = useApproveWeeklyVisitEstimate();
  const submitActual = useSubmitWeeklyVisitActual();
  const finalize = useFinalizeWeeklyVisitForm();
  const downloadPdf = useDownloadSiteVisitAuthPdf();
  const costsEditable = form.status !== 'Finalized';
  const estimateEditable = costsEditable && !form.estimateApprovedAt;
  const actualEditable = costsEditable && !form.actualSubmittedAt;
  const [view, setView] = useState<'bookings' | 'costs'>(initialView);
  const [costStage, setCostStage] = useState<'estimated' | 'actual'>(form.estimateApprovedAt ? 'actual' : 'estimated');

  const [managerDraft, setManagerDraft] = useState<string | null>(null);
  const [valueDraft, setValueDraft] = useState<Record<string, string>>({});
  const [draftVersion, setDraftVersion] = useState<{ updatedAt: string | null } | null>(null);
  const [confirmingFinalize, setConfirmingFinalize] = useState(false);
  const [zeroCostDraft, setZeroCostReason] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const actionLock = useRef(false);
  const siteManagerName = managerDraft ?? form.siteManagerName ?? '';
  const zeroCostReason = zeroCostDraft ?? form.zeroCostReason ?? '';
  const costKeys = (stage: 'estimated' | 'actual') => COST_ROWS.map((row) => stage === 'estimated' ? row.estKey : row.actKey);
  const costs = [...costKeys('estimated'), ...costKeys('actual')];
  const values = Object.fromEntries(costs.map((key) => [key, valueDraft[key] ?? String(form[key] ?? 0)]));
  const draftForm: WeeklyVisitForm = { ...form, ...Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Number(v) || 0])) };
  const totalEst = costTotal(draftForm, 'Est');
  const totalAct = costTotal(draftForm, 'Act');
  const busy = saveCosts.isPending || approveEstimate.isPending || submitActual.isPending || finalize.isPending || downloadPdf.isPending;
  const unsavedEstimate = estimateEditable && (siteManagerName.trim() !== (form.siteManagerName ?? '') ||
    costKeys('estimated').some((key) => Number(values[key]) !== form[key]));
  const unsavedActual = actualEditable && costKeys('actual').some((key) => Number(values[key]) !== form[key]);
  const hasUnsavedChanges = costStage === 'estimated' ? unsavedEstimate : unsavedActual;
  const draftConflict = !!draftVersion && draftVersion.updatedAt !== form.updatedAt && (unsavedEstimate || unsavedActual);
  const invalidAmount = (costStage === 'estimated' ? estimateEditable : actualEditable) && costKeys(costStage).some((key) => values[key] !== '' && !/^\d+(?:\.\d{1,2})?$/.test(values[key]));

  function editValue(key: string, value: string) {
    setSuccess(null);
    setDraftVersion((version) => (unsavedEstimate || unsavedActual) && version ? version : { updatedAt: form.updatedAt });
    setValueDraft((draft) => ({ ...draft, [key]: value }));
  }

  async function confirmedAction(action: () => Promise<unknown>, message: string, fallback: string) {
    if (!ready || actionLock.current) return;
    actionLock.current = true;
    setError(null);
    setSuccess(null);
    try {
      await action();
      setSuccess(message);
    } catch (cause) {
      setError(friendlyError(cause, fallback));
    } finally {
      actionLock.current = false;
    }
  }

  function save(stage: 'estimated' | 'actual') {
    if (draftConflict || invalidAmount) return;
    const patch: Record<string, number | string | null> = stage === 'estimated' ? { siteManagerName: siteManagerName.trim() || null } : {};
    const keys = costKeys(stage);
    for (const key of keys) patch[key] = Number(values[key]) || 0;
    void confirmedAction(async () => {
      const saved = await saveCosts.mutateAsync({ id: form.id, patch, expectedUpdatedAt: draftVersion ? draftVersion.updatedAt : form.updatedAt });
      if (stage === 'estimated') setManagerDraft(null);
      setValueDraft((draft) => Object.fromEntries(Object.entries(draft).filter(([key]) => !keys.some((savedKey) => key === savedKey))));
      setDraftVersion({ updatedAt: saved.updatedAt });
    }, stage === 'estimated' ? 'Estimate saved.' : 'Actual expenses saved.', 'Failed to save costs');
  }

  return (
    <>
      <div className={styles.sectitle}>
        Authorization form — Tsopoli site visit
        <span className={styles.sectitleCnt}>
          {fmtLongDate(activeDay)} · {visits.length} visit{visits.length === 1 ? '' : 's'}
        </span>
      </div>
      <button type="button" className={styles.pdfDownloadBtn} disabled={!ready || busy || unsavedEstimate || unsavedActual}
        onClick={() => void confirmedAction(() => downloadPdf.mutateAsync({ form, visits }), 'PDF prepared. Check your downloads.', 'Could not prepare the authorization PDF')}>
        {downloadPdf.isPending ? 'Preparing PDF…' : (<span className="inline-flex items-center gap-1"><Download className="size-4" aria-hidden="true" /> Download authorization form (PDF)</span>)}
      </button>

      {(unsavedEstimate || unsavedActual) && <p className={styles.fieldHint}>Save cost edits before downloading the PDF.</p>}
      {error && <p role="alert" className={styles.errorMsg}>{error}</p>}
      {success && <ActionSuccess>{success}</ActionSuccess>}

      <nav className={styles.layerNav} aria-label="Authorization sections">
        <button type="button" aria-pressed={view === 'bookings'} className={`${styles.layerTab} ${view === 'bookings' ? styles.layerTabActive : ''}`} onClick={() => setView('bookings')}>Bookings <span>{visits.length}</span></button>
        <button type="button" aria-pressed={view === 'costs'} className={`${styles.layerTab} ${view === 'costs' ? styles.layerTabActive : ''}`} onClick={() => setView('costs')}>Costs &amp; approval</button>
      </nav>

      {view === 'bookings' && <section aria-label="Bookings">
      <p className={styles.sectionIntro}>All bookings for this date, including Company Leads. The recorder is shown separately from ownership. Confirm attendance and send feedback from the Experience page.</p>
      {form.siteManagerName && <p className={styles.managerSummary}>Site manager: <strong>{form.siteManagerName}</strong></p>}

      <div className={styles.visitList}>
        {visits.length === 0 && <p className={styles.emptyMsg}>No site visits logged for this day yet.</p>}
        {visits.map((v) => (
          <VisitCard key={v.id} visit={v} canCancel={costsEditable} onConfirmed={onVisitAction} />
        ))}
      </div>
      </section>}

      {view === 'costs' && <section aria-label="Costs and approval">
      <div className={styles.sectitle}>Cost breakdown</div>
      <p className={styles.sectionIntro}>Record the estimate before the visit, then reconcile expenses afterward. The Experience day report holds the final client cost allocation.</p>
      <nav className={styles.layerNav} aria-label="Cost type">
        <button type="button" aria-pressed={costStage === 'estimated'} className={`${styles.layerTab} ${costStage === 'estimated' ? styles.layerTabActive : ''}`} onClick={() => setCostStage('estimated')}>Estimate · {costGhs(totalEst)}</button>
        <button type="button" aria-pressed={costStage === 'actual'} className={`${styles.layerTab} ${costStage === 'actual' ? styles.layerTabActive : ''}`} onClick={() => setCostStage('actual')}>Actual · {costGhs(totalAct)}</button>
      </nav>
      <div className={styles.costCard}>
        <label className={styles.label} htmlFor="site-manager-name">Site manager in charge</label>
        <input id="site-manager-name" className={styles.input} placeholder="e.g. Abdul Waheed" value={siteManagerName} onChange={(e) => { setManagerDraft(e.target.value); setSuccess(null); setDraftVersion((v) => (unsavedEstimate || unsavedActual) && v ? v : { updatedAt: form.updatedAt }); }} disabled={costStage !== 'estimated' || !estimateEditable || busy || !ready} />
        {costStage === 'estimated' && <>
        <div className={styles.costColTitle}>Estimated Cost</div>
        {COST_ROWS.map((r) => (
          <div className={styles.costRow} key={r.estKey}>
            <span className={styles.costLabel}>{r.estLabel}</span>
            <input
              aria-label={r.estLabel}
              className={styles.costInput}
              type="number"
              min="0"
              step="0.01"
              value={values[r.estKey]}
              disabled={!estimateEditable || busy || !ready}
              onChange={(e) => editValue(r.estKey, e.target.value)}
            />
          </div>
        ))}
        <div className={styles.costTotalRow}>
          <span>TOTAL COST GHS</span>
          <span>{costGhs(totalEst)}</span>
        </div>
        </>}

        {costStage === 'actual' && <>
        <div className={styles.costColTitle} style={{ marginTop: 16 }}>
          Actual Expenses
        </div>
        {COST_ROWS.map((r) => (
          <div className={styles.costRow} key={r.actKey}>
            <span className={styles.costLabel}>{r.actLabel}</span>
            <input
              aria-label={r.actLabel}
              className={styles.costInput}
              type="number"
              min="0"
              step="0.01"
              value={values[r.actKey]}
              disabled={!actualEditable || busy || !ready}
              onChange={(e) => editValue(r.actKey, e.target.value)}
            />
          </div>
        ))}
        <div className={styles.costTotalRow}>
          <span>TOTAL COST GHS</span>
          <span>{costGhs(totalAct)}</span>
        </div>
        {totalAct === 0 && !form.actualSubmittedAt && <label className={styles.label} htmlFor="zero-cost-reason">
          If no money was spent, explain why before submitting actuals
          <input id="zero-cost-reason" className={styles.input} value={zeroCostReason} disabled={!actualEditable || busy || !ready}
            onChange={(event) => { setZeroCostReason(event.target.value); setSuccess(null); }} />
        </label>}
        </>}
      </div>

      <div className={styles.approvedCard}>
        <strong>Estimate</strong> · {form.estimateApprovedAt ? `Approved by ${form.estimateApprovedByName ?? 'Management'} on ${form.estimateApprovedAt.slice(0, 16).replace('T', ' ')}` : 'Awaiting Management approval'}
        <br />
        <strong>Actual</strong> · {form.status === 'Finalized' ? (form.actualSubmittedAt ? `Approved by ${form.approvedByName ?? 'Management'}` : 'Legacy actual unconfirmed') : form.actualSubmittedAt ? `Submitted by ${form.actualSubmittedByName ?? 'staff'}; awaiting Management approval` : 'Not submitted'}
      </div>

      {form.status === 'Finalized' && form.actualSubmittedAt && (
        <div className={styles.approvedCard}>
          <div className={styles.sectitle} style={{ margin: 0 }}>
            Approved
          </div>
          <div className={styles.approvedRow}>
            <div>
              <div className={styles.fieldHint}>Approved by</div>
              <div className={styles.approvedName}>{form.approvedByName}</div>
              <div className={styles.fieldHint}>{(form.finalizedAt ?? '').slice(0, 16).replace('T', ' ')}</div>
            </div>
            {form.approvedSignature && <img src={form.approvedSignature} alt="Signature" className={styles.signatureImg} />}
          </div>
        </div>
      )}

      {invalidAmount && <p role="alert" className={styles.errorMsg}>Enter non-negative Ghana cedi amounts with no more than two decimal places.</p>}
      {draftConflict && <p role="alert" className={styles.errorMsg}>Another session changed this form. Review the saved version before re-entering any edits. <button type="button" onClick={() => { setValueDraft({}); setManagerDraft(null); setDraftVersion(null); }}>Discard unsaved cost edits</button></p>}

      <div className={styles.actionsCol}>
        {(costStage === 'estimated' ? estimateEditable : actualEditable) && (
          <button type="button" className={styles.saveBtn} disabled={!ready || busy || draftConflict || invalidAmount || !hasUnsavedChanges} onClick={() => save(costStage)}>
            {saveCosts.isPending ? 'Saving…' : `Save ${costStage === 'estimated' ? 'estimate' : 'actual expenses'}`}
          </button>
        )}
        {costStage === 'estimated' && estimateEditable && isManager && (
          <button type="button" className={styles.finalizeBtn} disabled={!ready || hasUnsavedChanges || busy || visits.length === 0}
            onClick={() => void confirmedAction(() => approveEstimate.mutateAsync(form.id), 'Estimate approved.', 'Could not approve estimate')}>
            {approveEstimate.isPending ? 'Approving estimate…' : 'Approve estimate'}
          </button>
        )}
        {costStage === 'actual' && actualEditable && form.estimateApprovedAt && (
          <button type="button" className={styles.finalizeBtn}
            disabled={!ready || hasUnsavedChanges || busy || (totalAct === 0 && zeroCostReason.trim().length < 10)}
            onClick={() => void confirmedAction(() => submitActual.mutateAsync({ id: form.id, zeroCostReason: totalAct === 0 ? zeroCostReason.trim() : null }), 'Actual costs submitted for Management review.', 'Could not submit actual costs')}>
            {submitActual.isPending ? 'Submitting…' : 'Submit actuals for Management review'}
          </button>
        )}
        {costStage === 'actual' && form.actualSubmittedAt && form.status === 'Open' && isManager && !confirmingFinalize && (
          <button type="button" className={styles.finalizeBtn} disabled={!ready || busy} onClick={() => setConfirmingFinalize(true)}>Approve actual costs</button>
        )}
        {hasUnsavedChanges && <p className={styles.fieldHint}>Save changes before moving to the next approval step.</p>}
        {confirmingFinalize && (
          <div className={styles.confirmBox}>
            <p className={styles.fieldHint}>Approve the submitted actual costs of {costGhs(totalAct)}? This locks the form and records your name and signature.</p>
            <div className={styles.confirmRow}>
              <button type="button" className={styles.cancelBtn} onClick={() => setConfirmingFinalize(false)}>
                Cancel
              </button>
              <button
                type="button"
                className={styles.finalizeBtn}
                style={{ flex: 1 }}
                disabled={!ready || busy}
                onClick={() => void confirmedAction(async () => {
                  await finalize.mutateAsync(form.id);
                  setConfirmingFinalize(false);
                }, 'Actual costs approved and the form is locked.', 'Could not approve this day')}
              >
                {finalize.isPending ? 'Approving…' : 'Yes, finalize'}
              </button>
            </div>
          </div>
        )}
      </div>
      </section>}
    </>
  );
}

// Master Spec 9.4: "Delete icon must work. Deletion requires confirmation
// and reason; it archives/cancels the visit and preserves audit history."
// Gated by the same costsEditable a day's cost inputs already respect --
// once a day's form is Finalized, its visit list is part of the approved
// record and shouldn't change underneath it.
type VisitCardMode = 'none' | 'menu' | 'cancel' | 'reschedule';

// Real user ask (2026-09-12): clicking the delete icon on a lead in the
// weekly authorization list should offer a choice -- "Remove from list
// completely" (the existing reason-required soft cancel) or
// "Reschedule" (pick a new date, the visit moves there and is tagged
// Rescheduled). Both close over the same visit; reschedule additionally
// surfaces the previous date so a reviewer can see what changed.
function VisitCard({ visit, canCancel, onConfirmed }: { visit: SiteVisit; canCancel: boolean; onConfirmed: (text: string, error?: boolean) => void }) {
  const profile = useSessionStore((s) => s.profile);
  const cancelVisit = useCancelSiteVisit();
  const rescheduleVisit = useRescheduleSiteVisit();
  const [mode, setMode] = useState<VisitCardMode>('none');
  const [reason, setReason] = useState('');
  const [newDate, setNewDate] = useState(visit.visitDate);
  const [newTime, setNewTime] = useState(() => siteVisitClockValue(visit.visitTime));
  const [rescheduleExpected, setRescheduleExpected] = useState<VisitScheduleSnapshot | null>(null);
  const [cancelExpected, setCancelExpected] = useState<VisitScheduleSnapshot | null>(null);
  const cancelLock = useRef(false);
  const reasonInput = useId();
  const moveLock = useRef(false);
  const dateInput = useId();
  const timeInput = useId();
  const [error, setError] = useState<string | null>(null);
  const canManageVisit = canCancel && canRescheduleVisit(visit) && (profile?.role === 'manager' || profile?.key === visit.agentKey);
  const accompanied = accompaniedText(visit.people, visit.accompanied);

  function reset() {
    setMode('none');
    setReason('');
    setNewDate(visit.visitDate);
    setNewTime(siteVisitClockValue(visit.visitTime));
    setRescheduleExpected(null);
    setCancelExpected(null);
    setError(null);
  }

  function startCancel() {
    setCancelExpected(visitScheduleSnapshot(visit));
    setReason('');
    setError(null);
    setMode('cancel');
  }

  async function confirmCancel() {
    if (!cancelExpected || !canManageVisit || cancelLock.current) return;
    setError(null);
    if (!reason.trim()) {
      setError('A reason is required.');
      return;
    }
    cancelLock.current = true;
    try {
      await cancelVisit.mutateAsync({ expected: cancelExpected, reason: reason.trim() });
      reset();
      onConfirmed('Visit cancelled. The original booking remains in the audit history.');
    } catch (error) {
      if (error instanceof VisitCancellationConflict) {
        reset();
        onConfirmed(error.message, true);
      } else if (canRetryRejectedVisitBooking(error)) {
        setError(friendlyError(error, 'Failed to cancel this visit'));
      } else {
        reset();
        onConfirmed('Could not confirm whether the visit was cancelled. Check the latest booking before trying again.', true);
      }
    } finally {
      cancelLock.current = false;
    }
  }

  function startReschedule() {
    setRescheduleExpected(visitScheduleSnapshot(visit));
    setNewDate(visit.visitDate);
    setNewTime(siteVisitClockValue(visit.visitTime));
    setError(null);
    setMode('reschedule');
  }

  async function confirmReschedule() {
    if (!rescheduleExpected || !canManageVisit || moveLock.current) return;
    setError(null);
    if (!newDate) {
      setError('Pick the new date.');
      return;
    }
    const time = newTime.trim() || null;
    if (isSameVisitSlot(rescheduleExpected, newDate, time)) {
      setError('Choose a different date or time before moving this visit.');
      return;
    }
    moveLock.current = true;
    try {
      const result = await rescheduleVisit.mutateAsync({ expected: rescheduleExpected, newDate, newTime: time });
      reset();
      onConfirmed(result.clientSmsRequested
        ? 'Visit moved. Client SMS requested; delivery is not confirmed.'
        : 'Visit moved. No client SMS was requested; contact the client directly.');
    } catch (error) {
      if (error instanceof VisitRescheduleConflict) {
        reset();
        onConfirmed(error.message, true);
      } else if (isCompanyVisitSlotConflict(error)) {
        setError('This Company Lead already has a visit at that estate and time. Choose a different slot.');
      } else if (canRetryRejectedVisitBooking(error)) {
        setError(friendlyError(error, 'Could not reschedule this visit. Check the new date and time.'));
      } else {
        reset();
        onConfirmed('Could not confirm whether the visit moved. Check the latest booking before trying again. No confirmation was sent.', true);
      }
    } finally {
      moveLock.current = false;
    }
  }

  return (
    <div className={styles.visitCard}>
      <div className={styles.visitTop}>
        <div className={styles.visitName}>{visit.name}</div>
        {canManageVisit && mode === 'none' && (
          <button type="button" className={styles.visitCancelIcon} title="Remove or reschedule this visit" aria-label={`Remove or reschedule visit for ${visit.name}`} onClick={() => setMode('menu')}>
            <X className="size-4" aria-hidden="true" />
          </button>
        )}
      </div>
      <div className={styles.visitMeta}>
        {visit.contact}{accompanied !== '-' && ` · ${accompanied} accompanied`}
      </div>
      <div className={styles.visitField}>Recorded by: {visit.agentName} · {visitClientPoolLabels[visitClientPool(visit.clientPool, visit.leadId)]} · Attendance: {visit.attended === true ? 'Attended' : visit.attended === false ? 'Did not attend' : 'Unconfirmed'}</div>
      <details className={styles.visitDetails}>
        <summary>Booking details</summary>
      {visit.purpose && <div className={styles.visitField}>Purpose: {visit.purpose}</div>}
      {visit.pickup && <div className={styles.visitField}>Pick-up: {visit.pickup}</div>}
      {visit.transport && <div className={styles.visitField}>Transport: {visit.transport}</div>}
      {visit.feedbackAfter && <div className={styles.visitField}>Feedback: {visit.feedbackAfter}</div>}
      </details>
      {error && mode === 'none' && <p role="alert" className={styles.errorMsg}>{error}</p>}
      {!visit.deletedAt && (
        <Link className={styles.fieldHint} href={`/dashboard/site-visits/experience?tab=feedback&date=${encodeURIComponent(visit.visitDate)}&visit=${encodeURIComponent(visit.id)}`}>
          Open Experience for attendance and feedback →
        </Link>
      )}
      {visit.status === 'Rescheduled' && visit.previousVisitDate && (
        <span className={styles.rescheduleTag}>Rescheduled from {visit.previousVisitDate}</span>
      )}

      {mode === 'menu' && (
        <div className={styles.cancelBox}>
          <div className={styles.menuBox}>
            <button type="button" className={styles.menuOption} onClick={startReschedule}>
              <Calendar className="inline size-4" aria-hidden="true" /> Reschedule to another day
            </button>
            <button type="button" className={`${styles.menuOption} ${styles.menuOptionDanger}`} onClick={startCancel}>
              <X className="inline size-4" aria-hidden="true" /> Remove from list completely
            </button>
            <button type="button" className={styles.cancelBtn} onClick={reset}>
              Back
            </button>
          </div>
        </div>
      )}

      {mode === 'cancel' && (
        <div className={styles.cancelBox}>
          <label htmlFor={reasonInput} className={styles.fieldHint}>Reason for cancelling (required)</label>
          <input id={reasonInput} className={styles.input} placeholder="e.g. Client no longer coming" disabled={cancelVisit.isPending} value={reason} onChange={(e) => setReason(e.target.value)} />
          {error && <p role="alert" className={styles.errorMsg}>{error}</p>}
          <div className={styles.confirmRow}>
            <button type="button" className={styles.cancelBtn} onClick={reset}>
              Back
            </button>
            <button type="button" className={styles.visitCancelConfirmBtn} disabled={cancelVisit.isPending || !canManageVisit} onClick={confirmCancel}>
              {cancelVisit.isPending ? 'Cancelling…' : 'Yes, cancel visit'}
            </button>
          </div>
        </div>
      )}

      {mode === 'reschedule' && (
        <div className={styles.cancelBox}>
          <label htmlFor={dateInput} className={styles.fieldHint}>New date</label>
          <input id={dateInput} className={styles.input} type="date" disabled={rescheduleVisit.isPending} value={newDate} onChange={(e) => setNewDate(e.target.value)} />
          <label htmlFor={timeInput} className={styles.fieldHint} style={{ marginTop: 8, display: 'block' }}>
            New time (optional, Ghana time)
          </label>
          <input id={timeInput} className={styles.input} type="time" step="1" disabled={rescheduleVisit.isPending} value={newTime} onChange={(e) => setNewTime(e.target.value)} />
          {error && <p role="alert" className={styles.errorMsg}>{error}</p>}
          <div className={styles.confirmRow}>
            <button type="button" className={styles.cancelBtn} disabled={rescheduleVisit.isPending} onClick={reset}>
              Back
            </button>
            <button type="button" className={styles.finalizeBtn} style={{ flex: 1 }} disabled={rescheduleVisit.isPending || !canManageVisit} onClick={confirmReschedule}>
              {rescheduleVisit.isPending ? 'Rescheduling…' : 'Move this visit'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
