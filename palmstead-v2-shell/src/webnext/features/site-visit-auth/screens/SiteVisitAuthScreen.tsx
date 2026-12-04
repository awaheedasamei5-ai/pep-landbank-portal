"use client";

import { useEffect, useState } from 'react';
import { Calendar, Download, X } from 'lucide-react';
import Link from 'next/link';
import type { SiteVisit, WeeklyVisitForm } from '../../../types/domain';
import { accompaniedText, allowedDayIsos, COST_ROWS, costTotal, currentWeekStartIso, fmtLongDate, weekRangeLabel } from '../lib/siteVisitAuthLogic';
import { useApproveWeeklyVisitEstimate, useCanViewSiteVisitAuth, useFinalizeWeeklyVisitForm, useSaveWeeklyVisitCosts, useStartWeeklyVisitForm, useSubmitWeeklyVisitActual, useWeeklyVisitForm, useWeekSiteVisits } from '../hooks/useSiteVisitAuth';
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
// apiLoadOrCreateWeeklyVisitForm exactly. Same one real adaptation as
// Banner Tracking's own port: web-next's "← Back" button (to its own
// /app/office hub, which doesn't exist here) is dropped -- this is now
// a direct top-level sidebar link like every other app in this shell.
export function SiteVisitAuthScreen() {
  const canView = useCanViewSiteVisitAuth();
  const profile = useSessionStore((s) => s.profile);
  const [weekStart, setWeekStart] = useState(currentWeekStartIso());
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  function jumpToDate(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value + 'T00:00:00Z'))) return;
    const date = new Date(value + 'T00:00:00Z');
    if (date.toISOString().slice(0, 10) !== value) return;
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    setWeekStart(date.toISOString().slice(0, 10));
    setSelectedDay(value);
  }
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('date');
    if (requested) jumpToDate(requested);
  }, []);

  const days = allowedDayIsos(weekStart);
  const { data: weekVisits, isLoading: visitsLoading, error: visitsError } = useWeekSiteVisits(weekStart);
  const activeDay = selectedDay && days.includes(selectedDay) ? selectedDay : days.find((d) => (weekVisits ?? []).some((v) => v.visitDate === d)) ?? days[0] ?? weekStart;

  const { data: form, isLoading: formLoading, error: formError } = useWeeklyVisitForm(weekStart, activeDay);
  const startForm = useStartWeeklyVisitForm();
  const [startError, setStartError] = useState<string | null>(null);
  const visits = (weekVisits ?? []).filter((v) => v.visitDate === activeDay);

  if (!canView) {
    return (
      <div className={styles.wrap}>
        <h1 className={styles.title}>Site Visit Authorization</h1>
        <p className={styles.sub}>Sign in to view the company site visit schedule.</p>
      </div>
    );
  }

  function shiftWeek(deltaDays: number) {
    const d = new Date(`${weekStart}T00:00:00`);
    d.setDate(d.getDate() + deltaDays);
    setWeekStart(d.toISOString().slice(0, 10));
    setSelectedDay(null);
  }

  return (
    <div className={styles.wrap}>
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
          {form && <span className={`${styles.statusTag} ${form.status === 'Finalized' ? styles.statusOk : styles.statusWarn}`}>
            {form.status === 'Finalized' ? 'Actual approved' : form.actualSubmittedAt ? 'Actual awaiting approval' : form.estimateApprovedAt ? 'Estimate approved' : 'Estimate draft'}
          </span>}
        </div>
        <div className={styles.dayRow}>
          {days.map((iso) => {
            const count = (weekVisits ?? []).filter((v) => v.visitDate === iso).length;
            const label = new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short' });
            const dayNum = new Date(`${iso}T00:00:00`).getDate();
            return (
              <button key={iso} type="button" className={`${styles.dayChip} ${iso === activeDay ? styles.dayChipOn : ''}`} onClick={() => setSelectedDay(iso)}>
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

      {(formLoading || visitsLoading) && <p className={styles.emptyMsg}>Loading…</p>}
      {visitsError && <p role="alert" className={styles.errorMsg}>Could not load this week&apos;s visits: {friendlyError(visitsError, 'Try again')}</p>}
      {formError && <p role="alert" className={styles.errorMsg}>Could not load this day&apos;s authorization: {friendlyError(formError, 'Try again')}</p>}
      {!formLoading && !visitsLoading && !formError && !visitsError && !form && <section className={styles.weekCard} aria-label="Authorization not started">
        <div className={styles.sectitle}>No cost authorization started for {fmtLongDate(activeDay)}</div>
        <p className={styles.sectionIntro}>{visits.length === 0
          ? 'No visits are booked for this day. Choose a booked day to prepare an estimate.'
          : `${visits.length} visit${visits.length === 1 ? ' is' : 's are'} booked. Start one shared authorization form for the day before entering an estimate.`}</p>
        {visits.length > 0 && <button type="button" className={styles.finalizeBtn} disabled={startForm.isPending}
          onClick={() => { setStartError(null); void startForm.mutateAsync({ weekStart, visitDate: activeDay }).catch((cause) => setStartError(friendlyError(cause, 'Could not start cost authorization'))); }}>
          {startForm.isPending ? 'Starting…' : 'Start cost authorization'}
        </button>}
        {startError && <p role="alert" className={styles.errorMsg}>{startError}</p>}
        {visits.length > 0 && <div className={styles.visitList}>{visits.map((visit) =>
          <VisitCard key={visit.id} visit={visit} canCancel />
        )}</div>}
      </section>}
      {form && <FormBody key={`${activeDay}:${form.id}`} form={form} visits={visits} activeDay={activeDay} isManager={profile?.role === 'manager'} />}
    </div>
  );
}

function FormBody({ form, visits, activeDay, isManager }: { form: WeeklyVisitForm; visits: SiteVisit[]; activeDay: string; isManager: boolean }) {
  const saveCosts = useSaveWeeklyVisitCosts();
  const approveEstimate = useApproveWeeklyVisitEstimate();
  const submitActual = useSubmitWeeklyVisitActual();
  const finalize = useFinalizeWeeklyVisitForm();
  const downloadPdf = useDownloadSiteVisitAuthPdf();
  const costsEditable = form.status !== 'Finalized';
  const estimateEditable = costsEditable && !form.estimateApprovedAt;
  const actualEditable = costsEditable && !form.actualSubmittedAt;
  const [view, setView] = useState<'bookings' | 'costs'>('bookings');
  const [costStage, setCostStage] = useState<'estimated' | 'actual'>('estimated');

  const [siteManagerName, setSiteManagerName] = useState(form.siteManagerName ?? '');
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(COST_ROWS.flatMap((r) => [[r.estKey, String(form[r.estKey] ?? 0)], [r.actKey, String(form[r.actKey] ?? 0)]])));
  const [confirmingFinalize, setConfirmingFinalize] = useState(false);
  const [zeroCostReason, setZeroCostReason] = useState(form.zeroCostReason ?? '');
  const [error, setError] = useState<string | null>(null);

  const draftForm: WeeklyVisitForm = { ...form, ...Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Number(v) || 0])) };
  const totalEst = costTotal(draftForm, 'Est');
  const totalAct = costTotal(draftForm, 'Act');
  const hasUnsavedChanges = siteManagerName.trim() !== (form.siteManagerName ?? '') || COST_ROWS.some((row) =>
    Number(values[row.estKey]) !== form[row.estKey] || Number(values[row.actKey]) !== form[row.actKey]);

  async function save(stage: 'estimated' | 'actual') {
    setError(null);
    const patch: Record<string, number | string | null> = stage === 'estimated' ? { siteManagerName: siteManagerName.trim() || null } : {};
    COST_ROWS.forEach((r) => {
      const key = stage === 'estimated' ? r.estKey : r.actKey;
      patch[key] = Number(values[key]) || 0;
    });
    try {
      await saveCosts.mutateAsync({ id: form.id, patch, expectedUpdatedAt: form.updatedAt });
    } catch (e) {
      setError(friendlyError(e, 'Failed to save'));
    }
  }

  return (
    <>
      <div className={styles.sectitle}>
        Authorization form — Tsopoli site visit
        <span className={styles.sectitleCnt}>
          {fmtLongDate(activeDay)} · {visits.length} visit{visits.length === 1 ? '' : 's'}
        </span>
      </div>
      <button type="button" className={styles.pdfDownloadBtn} disabled={downloadPdf.isPending} onClick={() => downloadPdf.mutate({ form, visits })}>
        {downloadPdf.isPending ? 'Preparing PDF…' : (<span className="inline-flex items-center gap-1"><Download className="size-4" aria-hidden="true" /> Download authorization form (PDF)</span>)}
      </button>

      <nav className={styles.layerNav} aria-label="Authorization sections">
        <button type="button" aria-pressed={view === 'bookings'} className={`${styles.layerTab} ${view === 'bookings' ? styles.layerTabActive : ''}`} onClick={() => setView('bookings')}>Bookings <span>{visits.length}</span></button>
        <button type="button" aria-pressed={view === 'costs'} className={`${styles.layerTab} ${view === 'costs' ? styles.layerTabActive : ''}`} onClick={() => setView('costs')}>Costs &amp; approval</button>
      </nav>

      {view === 'bookings' && <section aria-label="Bookings">
      <p className={styles.sectionIntro}>All bookings for this date. Confirm attendance and send feedback from the Experience page.</p>
      {form.siteManagerName && <p className={styles.managerSummary}>Site manager: <strong>{form.siteManagerName}</strong></p>}

      <div className={styles.visitList}>
        {visits.length === 0 && <p className={styles.emptyMsg}>No site visits logged for this day yet.</p>}
        {visits.map((v) => (
          <VisitCard key={v.id} visit={v} canCancel={costsEditable} />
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
        <input id="site-manager-name" className={styles.input} placeholder="e.g. Abdul Waheed" value={siteManagerName} onChange={(e) => setSiteManagerName(e.target.value)} disabled={!estimateEditable} />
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
              disabled={!estimateEditable}
              onChange={(e) => setValues((v) => ({ ...v, [r.estKey]: e.target.value }))}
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
              disabled={!actualEditable}
              onChange={(e) => setValues((v) => ({ ...v, [r.actKey]: e.target.value }))}
            />
          </div>
        ))}
        <div className={styles.costTotalRow}>
          <span>TOTAL COST GHS</span>
          <span>{costGhs(totalAct)}</span>
        </div>
        {totalAct === 0 && !form.actualSubmittedAt && <label className={styles.label} htmlFor="zero-cost-reason">
          If no money was spent, explain why before submitting actuals
          <input id="zero-cost-reason" className={styles.input} value={zeroCostReason} disabled={!actualEditable}
            onChange={(event) => setZeroCostReason(event.target.value)} />
        </label>}
        </>}
      </div>

      <div className={styles.approvedCard}>
        <strong>Estimate</strong> · {form.estimateApprovedAt ? `Approved by ${form.estimateApprovedByName ?? 'Management'} on ${form.estimateApprovedAt.slice(0, 16).replace('T', ' ')}` : 'Awaiting Management approval'}
        <br />
        <strong>Actual</strong> · {form.status === 'Finalized' ? `Approved by ${form.approvedByName ?? 'Management'}` : form.actualSubmittedAt ? `Submitted by ${form.actualSubmittedByName ?? 'staff'}; awaiting Management approval` : 'Not submitted'}
      </div>

      {form.status === 'Finalized' && (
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

      {error && <p className={styles.errorMsg}>{error}</p>}

      <div className={styles.actionsCol}>
        {(costStage === 'estimated' ? estimateEditable : actualEditable) && (
          <button type="button" className={styles.saveBtn} disabled={saveCosts.isPending} onClick={() => save(costStage)}>
            {saveCosts.isPending ? 'Saving…' : `Save ${costStage === 'estimated' ? 'estimate' : 'actual expenses'}`}
          </button>
        )}
        {costStage === 'estimated' && !form.estimateApprovedAt && isManager && (
          <button type="button" className={styles.finalizeBtn} disabled={hasUnsavedChanges || approveEstimate.isPending || visits.length === 0}
            onClick={() => { setError(null); void approveEstimate.mutateAsync(form.id).catch((cause) => setError(friendlyError(cause, 'Could not approve estimate'))); }}>
            {approveEstimate.isPending ? 'Approving estimate…' : 'Approve estimate'}
          </button>
        )}
        {costStage === 'actual' && form.estimateApprovedAt && !form.actualSubmittedAt && (
          <button type="button" className={styles.finalizeBtn}
            disabled={hasUnsavedChanges || submitActual.isPending || (totalAct === 0 && zeroCostReason.trim().length < 10)}
            onClick={() => { setError(null); void submitActual.mutateAsync({ id: form.id, zeroCostReason: totalAct === 0 ? zeroCostReason.trim() : null }).catch((cause) => setError(friendlyError(cause, 'Could not submit actual costs'))); }}>
            {submitActual.isPending ? 'Submitting…' : 'Submit actuals for Management review'}
          </button>
        )}
        {costStage === 'actual' && form.actualSubmittedAt && form.status === 'Open' && isManager && !confirmingFinalize && (
          <button type="button" className={styles.finalizeBtn} onClick={() => setConfirmingFinalize(true)}>Approve actual costs</button>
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
                disabled={finalize.isPending}
                onClick={() => {
                  setError(null);
                  void finalize.mutateAsync(form.id)
                    .then(() => setConfirmingFinalize(false))
                    .catch((cause) => setError(friendlyError(cause, 'Could not approve this day')));
                }}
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
function VisitCard({ visit, canCancel }: { visit: SiteVisit; canCancel: boolean }) {
  const profile = useSessionStore((s) => s.profile);
  const cancelVisit = useCancelSiteVisit();
  const rescheduleVisit = useRescheduleSiteVisit();
  const [mode, setMode] = useState<VisitCardMode>('none');
  const [reason, setReason] = useState('');
  const [newDate, setNewDate] = useState(visit.visitDate);
  const [newTime, setNewTime] = useState(visit.visitTime ?? '');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const canManageVisit = canCancel && (profile?.role === 'manager' || profile?.key === visit.agentKey);
  const accompanied = accompaniedText(visit.people, visit.accompanied);

  function reset() {
    setMode('none');
    setReason('');
    setNewDate(visit.visitDate);
    setNewTime(visit.visitTime ?? '');
    setError(null);
  }

  async function confirmCancel() {
    setError(null);
    if (!reason.trim()) {
      setError('A reason is required.');
      return;
    }
    try {
      await cancelVisit.mutateAsync({ id: visit.id, reason: reason.trim() });
    } catch (e) {
      setError(friendlyError(e, 'Failed to cancel this visit'));
    }
  }

  async function confirmReschedule() {
    setError(null);
    if (!newDate) {
      setError('Pick the new date.');
      return;
    }
    try {
      const result = await rescheduleVisit.mutateAsync({ id: visit.id, newDate, newTime: newTime.trim() || null });
      reset();
      setNotice(result.clientSmsSent
        ? 'Visit moved. The client reschedule SMS was accepted by the provider.'
        : 'Visit moved. The client SMS was not accepted; contact the client directly.');
    } catch (e) {
      setError(friendlyError(e, 'Failed to reschedule this visit'));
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
      <div className={styles.visitField}>Staff: {visit.agentName} · Attendance: {visit.attended === true ? 'Attended' : visit.attended === false ? 'Did not attend' : 'Unconfirmed'}</div>
      <details className={styles.visitDetails}>
        <summary>Booking details</summary>
      {visit.purpose && <div className={styles.visitField}>Purpose: {visit.purpose}</div>}
      {visit.pickup && <div className={styles.visitField}>Pick-up: {visit.pickup}</div>}
      {visit.transport && <div className={styles.visitField}>Transport: {visit.transport}</div>}
      {visit.feedbackAfter && <div className={styles.visitField}>Feedback: {visit.feedbackAfter}</div>}
      </details>
      {error && mode === 'none' && <p role="alert" className={styles.errorMsg}>{error}</p>}
      {!visit.deletedAt && (
        <a className={styles.fieldHint} href={`/dashboard/site-visits/experience?tab=feedback&date=${visit.visitDate}&visit=${visit.id}`}>
          Open Experience for attendance and feedback →
        </a>
      )}
      {notice && <p role="status" className={styles.fieldHint}>{notice}</p>}
      {visit.status === 'Rescheduled' && visit.previousVisitDate && (
        <span className={styles.rescheduleTag}>Rescheduled from {visit.previousVisitDate}</span>
      )}

      {mode === 'menu' && (
        <div className={styles.cancelBox}>
          <div className={styles.menuBox}>
            <button type="button" className={styles.menuOption} onClick={() => setMode('reschedule')}>
              <Calendar className="inline size-4" aria-hidden="true" /> Reschedule to another day
            </button>
            <button type="button" className={`${styles.menuOption} ${styles.menuOptionDanger}`} onClick={() => setMode('cancel')}>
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
          <label className={styles.fieldHint}>Reason for cancelling (required)</label>
          <input className={styles.input} placeholder="e.g. Client no longer coming" value={reason} onChange={(e) => setReason(e.target.value)} />
          {error && <p className={styles.errorMsg}>{error}</p>}
          <div className={styles.confirmRow}>
            <button type="button" className={styles.cancelBtn} onClick={reset}>
              Back
            </button>
            <button type="button" className={styles.visitCancelConfirmBtn} disabled={cancelVisit.isPending} onClick={confirmCancel}>
              {cancelVisit.isPending ? 'Cancelling…' : 'Yes, cancel visit'}
            </button>
          </div>
        </div>
      )}

      {mode === 'reschedule' && (
        <div className={styles.cancelBox}>
          <label className={styles.fieldHint}>New date</label>
          <input className={styles.input} type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} />
          <label className={styles.fieldHint} style={{ marginTop: 8, display: 'block' }}>
            New time (optional)
          </label>
          <input className={styles.input} type="time" value={newTime} onChange={(e) => setNewTime(e.target.value)} />
          {error && <p className={styles.errorMsg}>{error}</p>}
          <div className={styles.confirmRow}>
            <button type="button" className={styles.cancelBtn} onClick={reset}>
              Back
            </button>
            <button type="button" className={styles.finalizeBtn} style={{ flex: 1 }} disabled={rescheduleVisit.isPending} onClick={confirmReschedule}>
              {rescheduleVisit.isPending ? 'Rescheduling…' : 'Move this visit'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
