"use client";

import { feedbackVisitNoShowMessage } from '../../../shared/lib/sveEstate';
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Download, Sparkles, Star } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuthStore } from '@/stores/auth/auth-store';
import { SiteVisitRouteLink } from '@/webnext/features/site-visits/components/SiteVisitRouteLink';
import { SiteVisitBackLink } from '@/webnext/features/site-visits/components/SiteVisitBackLink';
import { loadImageAsDataUri } from '../../../shared/lib/image';
import type { PeriodRange } from '../../../shared/lib/periodFilter';
import { visitCostStatusLabel } from '../lib/visitCostStatus';
import { useSessionStore } from '../../../auth/useSessionStore';
import {
  useConversionAnalytics,
  useDownloadSveDayReportPdf,
  useDownloadSveSubmissionPdf,
  useGenerateClientFeedback,
  usePolishManagerNarrative,
  useSaveSveDayReport,
  useResendPublishedSveDayReport,
  useSendSveDayReport,
  useSendSveInvite,
  useSetSiteVisitAttendance,
  useSveDayReport,
  useSveDayReportsList,
  useSveRealtime,
  useSveVisits,
} from '../hooks/useSveManagement';
import { friendlyError } from '../../../shared/lib/friendlyError';
import { reviewDigest, reviewIsAnswered } from '../lib/sveReviewDigest';
import { needsSveFeedbackRecords, type SveExperienceView } from '../lib/sveVisitReadPlan';
import { svePublishReadiness } from '../lib/svePublishReadiness';
import { SVE_REVIEW_QUESTIONS } from '../../../types/domain';
import type { SveDayReportEntry, SveDayReview } from '../../../types/domain';
import { PeriodFilterBar } from '../../../shared/ui/PeriodFilterBar';
import { inPeriodRange, usePeriodFilter } from '../../../shared/lib/periodFilter';
import { APP_ORIGIN } from '../../../shared/lib/appOrigin';
import { sveInviteEligibility } from '../lib/inviteEligibility';
import { getDataSource } from '../../../data/source';
import { getSupabaseClient } from '../../../data/client';
import { staffSatisfactionEnabled } from '../lib/meterSummary';
import styles from './SveManagementScreen.module.css';

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

function inviteLink(token: string): string {
  return `${APP_ORIGIN}/visit-feedback/${token}`;
}

function fmtLongDate(iso: string): string {
  if (!iso) return iso;
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

function fmtGHS(n: number): string {
  return `GHS ${n.toLocaleString('en-GH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function validVisitDate(value: string | null): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

// Staff-side companion to the public SveFeedbackScreen -- see the
// SveInviteRecord/SveVisitStatus comments in types/domain.ts. Gated the
// same way real RLS gates the underlying tables: manager + the
// 'elias'/'emmanuel'/'elizabeth' allowlist, matching Site Visits itself.
// "Send invite" really does send a real SMS to the client (useSendSveInvite
// -> ds.sms.send, the same real Arkesel-backed send-sms Edge Function
// every other SMS in this app goes through) -- the Copy link button next
// to it stays as a fallback for sharing via WhatsApp/in person instead.
//
// In demo mode, an invite created here is a local-only simulation (same
// as every other demo write this session) -- its link will correctly
// show "not valid" on the public SveFeedbackScreen, which always talks
// to the real Supabase project (it has no demo/session concept at all).
// This is the intended demo/live boundary, not a bug.
//
// Real user ask (2026-09-05): "the report isn't supposed to be for a
// single client after client but a full report after every site visit."
// Two tabs -- the feedback inbox (per-client invites/ratings, unchanged)
// and Day reports (new: one report per real site-visit day, covering
// every client who visited that day).
export function SveManagementScreen({ view = 'feedback' }: { view?: SveExperienceView }) {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  // Real user ask (2026-09-11): "give all staff full access to the site
  // visit experience app." Was manager + elias/emmanuel/elizabeth only,
  // a leftover from when this was first built as a small pilot -- the
  // matching real RLS on all 4 SVE tables was opened the same way
  // (svei_staff_sel/upd/del, svesub_*, sve_day_reports_*, sve_report_
  // links_staff_sel), so this UI gate now matches what the database
  // actually allows.
  const hasAccess = !!profile;
  const reportAccess = useQuery({
    queryKey: ['sve-report-access', profile?.key, profile?.role],
    enabled: !!profile && !demoMode,
    retry: false,
    queryFn: async () => {
      const client = getSupabaseClient();
      if (!client) throw new Error('Report access is unavailable.');
      const [viewResult, manageResult] = await Promise.all([
        client.rpc('has_permission', { p_key: 'site_visit_experience.view_reports' }),
        client.rpc('has_permission', { p_key: 'site_visit_experience.manage_reports' }),
      ]);
      if (viewResult.error || manageResult.error) throw viewResult.error ?? manageResult.error;
      return { view: viewResult.data === true, manage: manageResult.data === true };
    },
  });
  const reportAccessUnavailable = reportAccess.isError || reportAccess.fetchStatus === 'paused';
  const canViewReports = demoMode || (!reportAccessUnavailable && reportAccess.data?.view === true);
  const canManageReports = demoMode || (canViewReports && reportAccess.data?.manage === true);
  useSveRealtime();
  const feedbackRead = useSveVisits({ enabled: needsSveFeedbackRecords(view, hasAccess, canManageReports) });
  // A failed refresh is not an empty list, and should not leave actions on an
  // unverified snapshot available after a lost connection or expired session.
  const { isLoading } = feedbackRead;
  const visitsUnavailable = feedbackRead.isError || feedbackRead.fetchStatus === 'paused';
  const visits = visitsUnavailable ? undefined : feedbackRead.data;
  const sendInvite = useSendSveInvite();
  const setAttendance = useSetSiteVisitAttendance();
  const downloadSubmission = useDownloadSveSubmissionPdf();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [manualCopyId, setManualCopyId] = useState<string | null>(null);
  const tab = view;
  const [selectedReportDate, setSelectedReportDate] = useState<string | null>(null);
  const [smsFailedId, setSmsFailedId] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<{ id: string; message: string } | null>(null);
  const [markingVisitId, setMarkingVisitId] = useState<string | null>(null);
  const [outcomeNotice, setOutcomeNotice] = useState<{ id: string; message: string; warning: boolean } | null>(null);
  const feedbackPeriod = usePeriodFilter();
  const filteredVisits = useMemo(() => (visits ?? []).filter((v) => inPeriodRange(v.siteVisit.visitDate, feedbackPeriod.range)), [visits, feedbackPeriod.range]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedTab = params.get('tab');
    if (view === 'feedback' && requestedTab === 'reports') {
      window.location.replace(`/dashboard/site-visits/experience/reports?date=${encodeURIComponent(params.get('date') ?? '')}`);
      return;
    }
    if (view === 'feedback' && requestedTab === 'conversion') {
      window.location.replace('/dashboard/site-visits/experience/performance');
      return;
    }
    const requestedDate = params.get('date');
    if (view === 'reports' && validVisitDate(requestedDate)) setSelectedReportDate(requestedDate);
    if (view === 'feedback' && validVisitDate(requestedDate)) {
      feedbackPeriod.setMode('day');
      feedbackPeriod.setDayKey(requestedDate);
      const requestedVisit = params.get('visit');
      if (requestedVisit && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestedVisit)) setExpanded(requestedVisit);
    }
  }, []);

  function updateLocation(nextTab: 'feedback' | 'reports' | 'conversion', date: string | null) {
    const url = new URL(window.location.href);
    url.searchParams.set('tab', nextTab);
    if (nextTab === 'reports' && date) url.searchParams.set('date', date);
    else url.searchParams.delete('date');
    url.searchParams.delete('visit');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }

  function selectReportDate(date: string | null) {
    setSelectedReportDate(date);
    updateLocation('reports', date);
  }

  async function sendInviteFor(siteVisitId: string) {
    setSmsFailedId((cur) => (cur === siteVisitId ? null : cur));
    setInviteError(null);
    try {
      const { smsSent } = await sendInvite.mutateAsync({ siteVisitId });
      if (!smsSent) setSmsFailedId(siteVisitId);
      return smsSent;
    } catch (error) {
      setInviteError({ id: siteVisitId, message: friendlyError(error, 'Could not send the invite') });
      return false;
    }
  }

  async function recordOutcome(siteVisit: NonNullable<ReturnType<typeof useSveVisits>['data']>[number]['siteVisit'], attended: boolean) {
    if (siteVisit.deletedAt || !validVisitDate(siteVisit.visitDate) || siteVisit.visitDate > new Date().toISOString().slice(0, 10)) return;
    if (markingVisitId) return;
    setMarkingVisitId(siteVisit.id);
    setOutcomeNotice(null);
    setInviteError(null);
    try {
      if (siteVisit.attended !== attended) await setAttendance.mutateAsync({ siteVisitId: siteVisit.id, attended });
      if (attended) {
        // The invite hook rechecks the saved visit before sending; a failed
        // provider call leaves a copyable link for the staff member.
        const needsInvite = !siteVisit.attended || !(visits ?? []).find((row) => row.siteVisit.id === siteVisit.id)?.invite;
        const smsSent = needsInvite ? await sendInviteFor(siteVisit.id) : null;
        setOutcomeNotice({
          id: siteVisit.id,
          message: smsSent === null ? 'Attendance was already confirmed. Use Resend feedback SMS below if the client needs the form again.'
            : smsSent ? 'Attendance confirmed. The feedback SMS was accepted by the provider.'
              : 'Attendance confirmed, but the feedback SMS was not sent. Use the feedback link or contact the client directly.',
          warning: smsSent === false,
        });
      } else if (siteVisit.attended !== false) {
        const message = feedbackVisitNoShowMessage(siteVisit.name, siteVisit.site);
        const client = demoMode ? null : getSupabaseClient();
        if (!demoMode && !client) throw new Error('The SMS service is unavailable. Attendance was saved; contact the client directly.');
        let recipient: string | null = siteVisit.contact;
        if (client) {
          const claim = await client.rpc('claim_site_visit_no_show_sms', { p_visit_id: siteVisit.id });
          if (claim.error) throw claim.error;
          recipient = claim.data as string | null;
        }
        if (!recipient) {
          setOutcomeNotice({ id: siteVisit.id, message: 'Did not attend recorded. The rescheduling SMS was already attempted for this visit date, or the client has no phone number. Please follow up directly if needed.', warning: true });
          return;
        }
        const smsSent = await getDataSource(demoMode).sms.send(
          recipient, message, 'site_visit_no_show_reschedule_offer', profile?.key ?? null,
        ).catch(() => false);
        if (client) {
          const result = await client.rpc('finish_site_visit_no_show_sms', { p_visit_id: siteVisit.id, p_visit_date: siteVisit.visitDate, p_sent: smsSent });
          if (result.error) throw result.error;
        }
        setOutcomeNotice({
          id: siteVisit.id,
          message: smsSent
            ? 'Did not attend recorded. The rescheduling offer was accepted by the SMS provider.'
            : 'Did not attend recorded, but the rescheduling SMS was not sent. Please contact the client directly.',
          warning: !smsSent,
        });
      }
    } catch (error) {
      setOutcomeNotice({ id: siteVisit.id, message: friendlyError(error, 'Could not record the visit outcome'), warning: true });
    } finally {
      setMarkingVisitId(null);
    }
  }

  if (!hasAccess) {
    return (
      <div className={styles.wrap}>
        <SiteVisitBackLink className="mb-2" />
        <h1 className={styles.title}>Site Visit Experience</h1>
        <p className={styles.sub}>You don&apos;t have access to this. Ask a manager if you need it.</p>
      </div>
    );
  }

  async function copyLink(token: string, id: string) {
    try {
      await navigator.clipboard.writeText(inviteLink(token));
      setManualCopyId(null);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 2000);
    } catch {
      // Clipboard permission can be blocked on a managed device. The URL is
      // otherwise not rendered, so keep a manual copy path for staff.
      setManualCopyId(id);
    }
  }

  return (
    <div className={styles.wrap}>
      <SiteVisitBackLink className="mb-2" />
      <h1 className={styles.title}>Site Visit Experience</h1>
      <p className={styles.sub}>On the visit day, confirm who attended. We send attending clients the feedback form and offer a new date to clients who could not attend.</p>

      <nav className={styles.tabRow} aria-label="Site visit experience pages">
        <SiteVisitRouteLink className={`${styles.tabBtn} ${tab === 'feedback' ? styles.tabBtnOn : ''}`} aria-current={tab === 'feedback' ? 'page' : undefined} href="/dashboard/site-visits/experience">Client feedback</SiteVisitRouteLink>
        {canViewReports && <SiteVisitRouteLink className={`${styles.tabBtn} ${tab === 'reports' ? styles.tabBtnOn : ''}`} aria-current={tab === 'reports' ? 'page' : undefined} href="/dashboard/site-visits/experience/reports">Day reports</SiteVisitRouteLink>}
        {staffSatisfactionEnabled && profile?.active === true && profile.role === 'manager' && !demoMode && (
          <SiteVisitRouteLink className={styles.tabBtn} href="/dashboard/site-visits/experience/staff-satisfaction">Staff Satisfaction</SiteVisitRouteLink>
        )}
        <SiteVisitRouteLink className={`${styles.tabBtn} ${tab === 'conversion' ? styles.tabBtnOn : ''}`} aria-current={tab === 'conversion' ? 'page' : undefined} href="/dashboard/site-visits/experience/performance">Performance</SiteVisitRouteLink>
      </nav>

      {tab === 'feedback' && (
        <>
          <PeriodFilterBar state={feedbackPeriod} {...(visits ? { resultCount: filteredVisits.length, totalCount: visits.length } : {})} />
          {isLoading && <p className={styles.emptyMsg} role="status">Loading client feedback…</p>}
          {visitsUnavailable && <FeedbackReadRetry retry={() => void feedbackRead.refetch()} busy={feedbackRead.isFetching} />}
          {filteredVisits.map(({ siteVisit, invite, submission }) => {
            const isOpen = expanded === siteVisit.id;
            const eligibility = sveInviteEligibility(siteVisit);
            const canMark = !siteVisit.deletedAt && validVisitDate(siteVisit.visitDate) && siteVisit.visitDate <= new Date().toISOString().slice(0, 10);
            return (
              <div className={`${styles.card} ${styles.feedbackCard}`} key={siteVisit.id}>
                <div className={styles.row}>
                  <span className={styles.avatar}>{initials(siteVisit.name)}</span>
                  <div className={styles.rowMain}>
                    <div className={styles.name}>{siteVisit.name}</div>
                    <div className={styles.meta}>
                      {siteVisit.site}
                      {siteVisit.plot ? ` · ${siteVisit.plot}` : ''}
                    </div>
                    {!invite && (
                      <div>
                        <span className={`${styles.status} ${styles.statusNone}`}>{eligibility.reason}</span>
                      </div>
                    )}
                    {invite && !submission && (
                      <div>
                        <span className={`${styles.status} ${styles.statusPending}`}>Awaiting response</span>
                      </div>
                    )}
                    {invite && submission && (
                      <div>
                        <span className={`${styles.status} ${styles.statusDone}`}>Feedback received</span>
                      </div>
                    )}
                  </div>
                  <div className={styles.right}>
                    <div className={styles.date}>{siteVisit.visitDate}</div>
                    <div className={styles.attendanceRow} aria-label={`Attendance for ${siteVisit.name}`}>
                      <button type="button" className={`${styles.attendanceBtn} ${siteVisit.attended === true ? styles.attendanceBtnAttendedOn : ''}`}
                        disabled={!canMark || markingVisitId !== null} aria-pressed={siteVisit.attended === true}
                        onClick={() => recordOutcome(siteVisit, true)}>Attended</button>
                      <button type="button" className={`${styles.attendanceBtn} ${siteVisit.attended === false ? styles.attendanceBtnNoShowOn : ''}`}
                        disabled={!canMark || markingVisitId !== null} aria-pressed={siteVisit.attended === false}
                        onClick={() => recordOutcome(siteVisit, false)}>Didn&apos;t attend</button>
                    </div>
                  </div>
                </div>
                <div className={styles.feedbackTools}>
                  {!canMark && !siteVisit.deletedAt && <span className={styles.meta}>Attendance opens on the visit day.</span>}
                  <SiteVisitRouteLink prefetch={false} className={styles.copyBtn} href={`/dashboard/site-visits/${siteVisit.id}`}>Open visit record</SiteVisitRouteLink>
                  {invite && !submission && <button type="button" className={styles.copyBtn} onClick={() => copyLink(invite.token, siteVisit.id)}>{copiedId === siteVisit.id ? 'Copied!' : 'Copy feedback link'}</button>}
                  {invite && !submission && eligibility.allowed && <button type="button" className={styles.copyBtn} disabled={sendInvite.isPending} onClick={() => sendInviteFor(siteVisit.id)}>{sendInvite.isPending ? 'Sending…' : 'Resend feedback SMS'}</button>}
                  {submission && <button type="button" className={styles.copyBtn} onClick={() => { downloadSubmission.reset(); setExpanded(isOpen ? null : siteVisit.id); }} aria-expanded={isOpen}>{isOpen ? 'Hide feedback' : 'View client feedback'}</button>}
                </div>
                {manualCopyId === siteVisit.id && invite && !submission && (
                  <label className={styles.manualCopy}>
                    Copy this feedback link manually
                    <input value={inviteLink(invite.token)} readOnly onFocus={(event) => event.currentTarget.select()} />
                  </label>
                )}
                {outcomeNotice?.id === siteVisit.id && <div className={outcomeNotice.warning ? styles.smsWarning : styles.reportSentNote} role="status">{outcomeNotice.message}</div>}
                {inviteError?.id === siteVisit.id && <div className={styles.inviteError} role="alert">{inviteError.message}</div>}
                {smsFailedId === siteVisit.id && (
                  <div className={styles.smsWarning}>
                    The invite was created, but the SMS could not be sent to {siteVisit.contact || 'this number'} — use Copy link to share it another way (WhatsApp, in person).
                  </div>
                )}
                {isOpen && submission && (
                  <div className={styles.detail}>
                    <div className={styles.ratingRow}>
                      <div className={styles.ratingBox}>
                        <div className={styles.ratingVal}>{submission.overallRating ?? '—'} <Star className="inline size-4" aria-hidden="true" /></div>
                        <div className={styles.ratingLbl}>Overall</div>
                      </div>
                      <div className={styles.ratingBox}>
                        <div className={styles.ratingVal}>{submission.relationshipRating ?? '—'} <Star className="inline size-4" aria-hidden="true" /></div>
                        <div className={styles.ratingLbl}>Handling</div>
                      </div>
                      <div className={styles.ratingBox}>
                        <div className={styles.ratingVal}>{submission.npsScore ?? '—'}</div>
                        <div className={styles.ratingLbl}>NPS</div>
                      </div>
                    </div>
                    {submission.journeyRating && (
                      <div className={styles.detailRow}>
                        <span className={styles.detailLabel}>Journey</span>
                        <span className={styles.detailValue}>{submission.journeyRating}</span>
                      </div>
                    )}
                    {submission.siteDescriptionRating && (
                      <div className={styles.detailRow}>
                        <span className={styles.detailLabel}>Site match</span>
                        <span className={styles.detailValue}>{submission.siteDescriptionRating}</span>
                      </div>
                    )}
                    {submission.purchaseIntent && (
                      <div className={styles.detailRow}>
                        <span className={styles.detailLabel}>Purchase intent</span>
                        <span className={styles.detailValue}>{submission.purchaseIntent}</span>
                      </div>
                    )}
                    {submission.handlingFeedback && (
                      <div className={styles.detailRow}>
                        <span className={styles.detailLabel}>On the handling</span>
                        <span className={styles.detailValue}>{submission.handlingFeedback}</span>
                      </div>
                    )}
                    {submission.improvementSuggestions && (
                      <div className={styles.detailRow}>
                        <span className={styles.detailLabel}>Improvement ideas</span>
                        <span className={styles.detailValue}>{submission.improvementSuggestions}</span>
                      </div>
                    )}
                    {submission.additionalComments && (
                      <div className={styles.detailRow}>
                        <span className={styles.detailLabel}>Additional comments</span>
                        <span className={styles.detailValue}>{submission.additionalComments}</span>
                      </div>
                    )}
                    <div className={styles.row} style={{ marginTop: '0.5rem' }}>
                      <button
                        type="button"
                        className={styles.copyBtn}
                        disabled={downloadSubmission.isPending}
                        onClick={() => downloadSubmission.mutate({ siteVisit, submission })}
                      >
                        {downloadSubmission.isPending ? (
                          'Preparing…'
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            <Download className="size-4" aria-hidden="true" /> Download this feedback
                          </span>
                        )}
                      </button>
                    </div>
                    {downloadSubmission.variables?.siteVisit.id === siteVisit.id && downloadSubmission.isError &&
                      <p className={styles.reportError} role="alert">Could not prepare the feedback PDF. Try downloading again.</p>}
                    <p className={styles.reportHint}>Build this client into a full day report from the &quot;Day reports&quot; tab above.</p>
                  </div>
                )}
              </div>
            );
          })}
          {visits && visits.length === 0 && !isLoading && <p className={styles.emptyMsg}>No site visits logged yet.</p>}
          {visits && visits.length > 0 && filteredVisits.length === 0 && !isLoading && (
            <p className={styles.emptyMsg}>No site visits for {feedbackPeriod.label}. Widen the filter above to see older ones.</p>
          )}
        </>
      )}

      {tab === 'reports' && (reportAccessUnavailable && !demoMode
        ? <FeedbackReadRetry message="Report access could not be checked." retry={() => void reportAccess.refetch()} busy={reportAccess.isFetching} />
        : reportAccess.isPending && !demoMode
          ? <p className={styles.emptyMsg} role="status">Checking report access…</p>
          : canViewReports
            ? <DayReportsTab key={`${profile?.key}:${profile?.role}:${demoMode}`} selectedDate={selectedReportDate} onSelectDate={selectReportDate} canManage={canManageReports} />
            : <p className={styles.emptyMsg}>Day reports are restricted for this account. Ask Management for access if you need them.</p>)}
      {tab === 'conversion' && <ConversionTab />}
    </div>
  );
}
function FeedbackReadRetry({ retry, busy, message = 'Site visits and feedback could not be loaded.' }: { retry: () => void; busy: boolean; message?: string }) {
  return (
    <div className={styles.reportError}>
      <p role="alert">{message}</p>
      <button type="button" className={styles.copyBtn} onClick={retry} disabled={busy}>{busy ? 'Retrying…' : 'Retry'}</button>
    </div>
  );
}
// Real user ask (2026-11-05, Phase D, docs/plans/43 section 2.3): "which
// salesperson is converting their site goers and who isn't." A read-only
// report for Management, not a thing a site manager fills in -- its own
// tab rather than crammed into the per-day editor, per the plan's own
// recommendation.
function priorEqualPeriod(range: PeriodRange | null): PeriodRange | null {
  if (!range || range.from > range.to) return null;
  const start = Date.parse(`${range.from}T00:00:00Z`);
  const end = Date.parse(`${range.to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const length = end - start + 86400000;
  return {
    from: new Date(start - length).toISOString().slice(0, 10),
    to: new Date(start - 86400000).toISOString().slice(0, 10),
  };
}

function ConversionTab() {
  const period = usePeriodFilter();
  const { stats, readState, retry, isRetrying } = useConversionAnalytics(period.range);
  const comparisonRange = priorEqualPeriod(period.range);
  const { stats: priorStats, readState: priorState } = useConversionAnalytics(comparisonRange);
  const profile = useSessionStore((s) => s.profile);
  const [cohortFilter, setCohortFilter] = useState('all');
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const isManager = profile?.role === 'manager';
  const matchesCohort = (row: (typeof stats)[number]) => isManager
    ? cohortFilter === 'all' || row.cohortKey === cohortFilter
    : row.pool === 'personal' && row.cohortKey === `personal:${profile?.key}`;
  const visible = stats.filter(matchesCohort);
  const booked = visible.reduce((sum, row) => sum + row.visitorsBrought, 0);
  const attended = visible.reduce((sum, row) => sum + row.attended, 0);
  const noShow = visible.reduce((sum, row) => sum + row.noShow, 0);
  const approvedCost = visible.reduce((sum, row) => sum + (row.attributedCost ?? 0), 0);
  const costedAttendees = visible.reduce((sum, row) => sum + row.costedVisits, 0);
  const approvedZeroCost = visible.reduce((sum, row) => sum + row.approvedZeroCost, 0);
  const awaitingCostApproval = visible.reduce((sum, row) => sum + row.awaitingCostApproval, 0);
  const allocationMissing = visible.reduce((sum, row) => sum + row.allocationMissing, 0);
  const priorVisible = priorStats.filter(matchesCohort);
  const priorBooked = comparisonRange ? priorVisible.reduce((sum, row) => sum + row.visitorsBrought, 0) : null;
  const priorAttended = comparisonRange ? priorVisible.reduce((sum, row) => sum + row.attended, 0) : null;
  async function downloadPerformance() {
    setPdfBusy(true); setPdfError('');
    try {
      const [{ buildSvePerformancePdf }, logo] = await Promise.all([import('../lib/svePerformancePdf'), loadImageAsDataUri('/logo.png').catch(() => null)]);
      const currentProfile = useAuthStore.getState().profile;
      if (!profile || currentProfile?.key !== profile.key || currentProfile.role !== profile.role) return;
      const scope = isManager
        ? cohortFilter === 'all' ? 'All client groups' : visible[0]?.agentName ?? 'Selected client group'
        : 'My client visits';
      const doc = buildSvePerformancePdf(visible, period.label, comparisonRange ? priorVisible : null, logo, profile.name,
        comparisonRange ? `${comparisonRange.from} to ${comparisonRange.to}` : undefined, scope);
      doc.save(`Site-visit-performance-${period.range?.from ?? 'all'}-${period.range?.to ?? 'time'}.pdf`);
    } catch {
      setPdfError('Could not prepare this report. Please try again.');
    } finally { setPdfBusy(false); }
  }
  const palette = ['#e75a37', '#155e75', '#22a06b', '#8b5cf6', '#d69e2e', '#be4178', '#0f766e', '#6b7280'];
  const segments = isManager && cohortFilter === 'all'
    ? visible.map((row, index) => ({ label: row.agentName, value: row.attended, color: palette[index % palette.length] }))
    : [
      { label: 'Attended', value: attended, color: '#22a06b' },
      { label: 'Did not attend', value: noShow, color: '#e75a37' },
      { label: 'Unconfirmed', value: Math.max(0, booked - attended - noShow), color: '#94a3b8' },
    ];
  const chartTotal = segments.reduce((sum, segment) => sum + segment.value, 0);
  let cumulative = 0;
  const gradient = chartTotal > 0 ? `conic-gradient(${segments.filter((segment) => segment.value > 0).map((segment) => {
    const start = cumulative;
    cumulative += segment.value / chartTotal * 100;
    return `${segment.color} ${start}% ${cumulative}%`;
  }).join(', ')})` : 'conic-gradient(var(--c-line) 0 100%)';

  return (
    <>
      <p className={styles.sub}>Visit outcomes, approved spending and linked sales are grouped by client ownership, not by who logged the booking.</p>
      <PeriodFilterBar state={period} {...(readState === 'ready' ? { resultCount: visible.length, totalCount: stats.length } : {})} />
      <div className={styles.performanceActions}>
        <p>{isManager
          ? 'Company Leads and bookings without verified ownership stay separate from staff client totals.'
          : 'Your own client visits and approved costs only. Company Lead bookings you log still appear in the visit register, not in your personal performance.'}</p>
        <Button type="button" disabled={readState !== 'ready' || (comparisonRange !== null && priorState !== 'ready') || pdfBusy} onClick={() => void downloadPerformance()}>
          <Download className="size-4" aria-hidden="true" /> {pdfBusy ? 'Preparing PDF…' : 'Download performance PDF'}
        </Button>
      </div>
      {pdfError && <p role="alert" className={styles.reportError}>{pdfError}</p>}
      {isManager && <label className={styles.staffFilter}>Client group
        <select className={styles.select} value={cohortFilter} onChange={(event) => setCohortFilter(event.target.value)}>
          <option value="all">All client groups</option>
          {stats.map((row) => <option key={row.cohortKey} value={row.cohortKey}>{row.agentName}</option>)}
          {cohortFilter !== 'all' && !stats.some((row) => row.cohortKey === cohortFilter)
            && <option value={cohortFilter}>Selected group (no bookings)</option>}
        </select>
      </label>}
      {readState === 'loading' && <p role="status" className={styles.emptyMsg}>Loading visit performance…</p>}
      {readState === 'error' && <div className={styles.reportError}>
        <p role="alert">Visit performance could not be loaded. No totals are shown until all sources are available.</p>
        <button type="button" className={styles.copyBtn} onClick={retry} disabled={isRetrying}>{isRetrying ? 'Retrying…' : 'Retry'}</button>
      </div>}
      {readState === 'ready' && visible.length === 0 && <p className={styles.emptyMsg}>No site visits for this view and {period.label}. Widen the date range or choose another client group.</p>}
      {comparisonRange && priorState === 'ready' && readState === 'ready' && <p className={styles.periodComparison}>
        Previous {comparisonRange.from} to {comparisonRange.to}: <strong>{priorBooked} booked</strong> and <strong>{priorAttended} attended</strong>.
        {' '}Current: <strong>{booked} booked</strong> and <strong>{attended} attended</strong>.
      </p>}
      {visible.length > 0 && <section className={styles.performanceOverview} aria-label="Visit performance summary">
        <div className={styles.donut} style={{ background: gradient }} role="img" aria-label={segments.map((segment) => `${segment.label}: ${segment.value}`).join(', ')}>
          <div className={styles.donutCore}><strong>{attended}</strong><span>attended</span></div>
        </div>
        <div className={styles.performanceSummary}>
          <div className={styles.metricGrid}>
            <div><strong>{booked}</strong><span>Booked</span></div>
            <div><strong>{noShow}</strong><span>Did not attend</span></div>
            <div><strong>{costedAttendees + approvedZeroCost ? fmtGHS(approvedCost) : '—'}</strong><span>Approved visit cost</span></div>
            <div><strong>{costedAttendees + approvedZeroCost ? fmtGHS(approvedCost / (costedAttendees + approvedZeroCost)) : '—'}</strong><span>Cost per approved attendee</span></div>
          </div>
          <p className={styles.costCoverage}>Cost review: <strong>{awaitingCostApproval} awaiting approval</strong> · {approvedZeroCost} approved at zero cost · {allocationMissing} approved but missing allocation. Unconfirmed visits are separate from these counts.</p>
          <div className={styles.chartLegend}>{segments.filter((segment) => segment.value > 0).map((segment) => <div key={segment.label}><i style={{ background: segment.color }} />{segment.label}<strong>{segment.value} · {Math.round(segment.value / chartTotal * 100)}%</strong></div>)}</div>
        </div>
      </section>}
      {visible.length > 0 && <section className={styles.performanceRoster} aria-label={isManager ? 'Performance by client group' : 'My client visits'}>
        <div className={styles.rosterHead}><strong>{isManager ? 'Performance by client group' : 'My client visits'}</strong><span>Select a group for visit details; scroll the table for costs</span></div>
        <div className={styles.rosterScroller}><table className={styles.rosterTable}>
          <thead><tr><th>Client group</th><th>Booked</th><th>Attended</th><th>No show</th><th>Verified leads</th><th>Fully paid</th><th>Approved cost</th><th>Cost review</th></tr></thead>
          <tbody>{visible.map((s) => <tr key={s.cohortKey}>
            <th scope="row"><details className={styles.staffDrilldown}><summary>{s.agentName}{s.visitorsBrought === 0 && <span className={styles.zeroFlag}>No bookings</span>}</summary>
              <div className={styles.staffClientList}>{s.clients.length ? s.clients.map((client) =>
                <SiteVisitRouteLink prefetch={false} key={client.visitId} href={`/dashboard/site-visits/${client.visitId}`}>
                  <strong>{client.name}</strong><span>{client.visitDate} · {client.site} · {client.outcome} · {visitCostStatusLabel[client.costStatus]}</span>
                </SiteVisitRouteLink>) : <p>No client visits in this period.</p>}</div>
            </details></th>
            <td>{s.visitorsBrought}</td><td>{s.attended}</td><td>{s.noShow}</td><td>{s.pool === 'personal' || s.pool === 'company' ? s.matchedLeads : '—'}</td><td>{s.pool === 'personal' || s.pool === 'company' ? s.converted : '—'}</td>
            <td>{s.costedVisits + s.approvedZeroCost ? fmtGHS(s.attributedCost ?? 0) : 'Not approved'}</td>
            <td>{s.awaitingCostApproval} awaiting · {s.approvedZeroCost} zero · {s.allocationMissing} exception</td>
          </tr>)}</tbody>
        </table></div>
      </section>}
    </>
  );
}

function DayReportsTab({ selectedDate, onSelectDate, canManage }: {
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
  canManage: boolean;
}) {
  const reportList = useSveDayReportsList(canManage);
  const reportsError = reportList.isError || reportList.fetchStatus === 'paused';
  const reportsLoading = reportList.isLoading || (!reportList.data && reportList.isPending && !reportsError);
  const dayReports = reportsError ? undefined : reportList.data;
  const retryReports = reportList.refetch;
  const download = useDownloadSveDayReportPdf();
  const resend = useResendPublishedSveDayReport();
  const [resendId, setResendId] = useState<string | null>(null);
  const demoMode = useSessionStore((s) => s.demoMode);
  const daysPeriod = usePeriodFilter();
  const sentPeriod = usePeriodFilter();
  const [listView, setListView] = useState<'work' | 'published'>('work');
  const activeListView = canManage ? listView : 'published';
  const feedbackRead = useSveVisits({ enabled: needsSveFeedbackRecords('reports', true, canManage, activeListView === 'work' || !!selectedDate) });
  const visitsUnavailable = feedbackRead.isError || feedbackRead.fetchStatus === 'paused';
  const visitsLoading = feedbackRead.isLoading;
  const visits = visitsUnavailable ? undefined : feedbackRead.data;

  const allDays = useMemo(() => {
    const map = new Map<string, number>();
    (visits ?? []).forEach((v) => {
      if (v.siteVisit.deletedAt) return;
      map.set(v.siteVisit.visitDate, (map.get(v.siteVisit.visitDate) ?? 0) + 1);
    });
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [visits]);
  const days = useMemo(() => allDays.filter(([date]) => inPeriodRange(date, daysPeriod.range)), [allDays, daysPeriod.range]);
  const reportByDate = useMemo(() => new Map((dayReports ?? []).map(report => [report.visitDate, report])), [dayReports]);
  const openDays = useMemo(() => days.filter(([date]) => reportByDate.get(date)?.status !== 'sent'), [days, reportByDate]);
  const allOpenDays = useMemo(() => allDays.filter(([date]) => reportByDate.get(date)?.status !== 'sent'), [allDays, reportByDate]);

  const allSentReports = useMemo(() => (dayReports ?? []).filter((r) => r.status === 'sent'), [dayReports]);
  const sentReports = useMemo(() => allSentReports.filter((r) => inPeriodRange(r.visitDate, sentPeriod.range)), [allSentReports, sentPeriod.range]);
  if (selectedDate && !canManage) return <div><button type="button" className={styles.copyBtn} onClick={() => onSelectDate(null)}><ArrowLeft className="size-4" aria-hidden="true" /> Back to published reports</button><p className={styles.emptyMsg}>Management assigns day-report editing in Staff access.</p></div>;
  if (selectedDate && visitsUnavailable) return <div><button type="button" className={styles.copyBtn} onClick={() => onSelectDate(null)}>Back to day reports</button><FeedbackReadRetry retry={() => void feedbackRead.refetch()} busy={feedbackRead.isFetching} /></div>;
  if (selectedDate && visitsLoading) return (
    <div>
      <button type="button" className={styles.copyBtn} onClick={() => onSelectDate(null)}>
        <ArrowLeft className="size-4" aria-hidden="true" /> Back to day reports
      </button>
      <p role="status" className={styles.emptyMsg}>Loading visits for this day…</p>
    </div>
  );
  if (selectedDate && !visits?.some((visit) => !visit.siteVisit.deletedAt && visit.siteVisit.visitDate === selectedDate)) {
    return <div><button type="button" className={styles.copyBtn} onClick={() => onSelectDate(null)}><ArrowLeft className="size-4" aria-hidden="true" /> Back to day reports</button><p className={styles.emptyMsg}>No accessible visit is scheduled for this date.</p></div>;
  }
  if (selectedDate) return <DayReportEditor visitDate={selectedDate} onClose={() => onSelectDate(null)} />;
  if (reportsLoading) return <p role="status" className={styles.emptyMsg}>Loading day reports…</p>;
  if (reportsError) return <div className={styles.reportError}><p role="alert">Day reports could not be loaded.</p><button type="button" className={styles.copyBtn} disabled={reportList.isFetching} onClick={() => void retryReports()}>{reportList.isFetching ? 'Retrying…' : 'Retry'}</button></div>;

  return (
    <>
      {canManage && <nav className={styles.reportLayers} aria-label="Day report sections">
        <button type="button" aria-pressed={activeListView === 'work'} className={activeListView === 'work' ? styles.reportLayerOn : ''} onClick={() => setListView('work')}>To prepare {visits && <span>{allOpenDays.length}</span>}</button>
        <button type="button" aria-pressed={activeListView === 'published'} className={activeListView === 'published' ? styles.reportLayerOn : ''} onClick={() => setListView('published')}>Published <span>{allSentReports.length}</span></button>
      </nav>}

      {activeListView === 'work' && (visitsUnavailable
        ? <FeedbackReadRetry retry={() => void feedbackRead.refetch()} busy={feedbackRead.isFetching} />
        : visitsLoading || !visits
          ? <p className={styles.emptyMsg} role="status">Loading visits…</p>
          : <section aria-label="Reports to prepare">
      <p className={styles.sub}>One day report covers every client booked on that date. Open a day to review feedback, record costs and prepare the report.</p>
      <PeriodFilterBar state={daysPeriod} resultCount={openDays.length} totalCount={allOpenDays.length} />
      <div className={styles.dayReportList}>{openDays.map(([date, count]) => {
        const existing = reportByDate.get(date);
        return (
          <div key={date} className={styles.dayReportRow}>
              <div className={styles.rowMain}>
                <div className={styles.name}>{fmtLongDate(date)}</div>
                <div className={styles.meta}>
                  {count} client{count === 1 ? '' : 's'} scheduled
                </div>
                {existing && (
                  <span className={`${styles.status} ${existing.status === 'sent' ? styles.statusDone : styles.statusPending}`}>
                    {existing.status === 'sent' ? 'Report published' : 'Draft in progress'}
                  </span>
                )}
              </div>
              <div className={styles.right}>
                <button type="button" className={styles.viewBtn} onClick={() => onSelectDate(date)}>
                  {existing ? 'Continue' : 'Build report'}
                </button>
              </div>
          </div>
        );
      })}</div>
      {allDays.length === 0 && !visitsLoading && <p className={styles.emptyMsg}>No site visits logged yet.</p>}
      {allDays.length > 0 && openDays.length === 0 && <p className={styles.emptyMsg}>No reports to prepare for {daysPeriod.label}. Widen the filter or view Published.</p>}
      </section>)}

      {activeListView === 'published' && <section aria-label="Published reports">
      <p className={styles.sub}>{canManage ? 'Review or download a finished day report.' : 'Download published day reports. Management can assign report editing in Staff access.'}</p>
      <PeriodFilterBar state={sentPeriod} resultCount={sentReports.length} totalCount={allSentReports.length} />
      <div className={styles.dayReportList}>{sentReports.map((r) => (
        <div key={r.id} className={styles.dayReportRow}>
            <div className={styles.rowMain}>
              <div className={styles.name}>{fmtLongDate(r.visitDate)}</div>
              <div className={styles.meta}>
                {r.scheduledClientCount} scheduled client{r.scheduledClientCount === 1 ? '' : 's'} · published {r.sentAt ? new Date(r.sentAt).toLocaleDateString('en-GB') : ''}
              </div>
            </div>
            <div className={styles.dayReportActions}>
              {canManage && <button type="button" className={styles.viewBtn} onClick={() => onSelectDate(r.visitDate)}>Review</button>}
              {canManage && !demoMode && <button type="button" className={styles.copyBtn} disabled={resend.isPending} onClick={() => {
                resend.reset();
                setResendId(r.id);
              }}>Re-send original link</button>}
              <button type="button" className={styles.copyBtn} disabled={download.isPending} onClick={() => download.mutate(r)}>
                {download.isPending ? 'Preparing…' : (<span className="inline-flex items-center gap-1"><Download className="size-4" aria-hidden="true" /> Download</span>)}
              </button>
            </div>
        </div>
      ))}</div>
      {download.error && <p role="alert" className={styles.reportError}>{friendlyError(download.error, 'Could not download the published PDF')}</p>}
      {canManage && resendId && <section className={styles.card} aria-label="Re-send original report">
        <p>Share the existing report link for {fmtLongDate(sentReports.find(r => r.id === resendId)?.visitDate ?? '')} with active managers. The original PDF won’t change.</p>
        {!resend.data && <button type="button" className={styles.viewBtn} disabled={resend.isPending} onClick={() => resend.confirmResend(resendId)}>
          {resend.isPending ? 'Re-sending…' : 'Confirm re-send'}
        </button>}
        <button type="button" className={styles.copyBtn} disabled={resend.isPending} onClick={() => setResendId(null)}>{resend.data ? 'Close' : 'Cancel'}</button>
        {resend.error && <p role="alert">{friendlyError(resend.error, 'Re-send could not be confirmed.')}</p>}
        {resend.data && <p role="status">
          Original link: {resend.data.notificationSent ? `in-app sent to ${resend.data.managerCount}` : 'no in-app delivery confirmed'}.
          {' '}SMS: {resend.data.smsSent} of {resend.data.smsAttempted} accepted by the provider.
        </p>}
      </section>}
      {sentReports.length === 0 && <p className={styles.emptyMsg}>No sent reports in this range.</p>}
      </section>}
    </>
  );
}

// The full report-building flow, real user ask spelled out end to end:
// AI analyzes each client's own submitted feedback into a per-client
// section; the site manager writes their own real account of the day
// (and, per client, what that client said/asked on site); a second AI
// pass polishes the site manager's own raw text into professional prose
// without inventing anything; then one Submit compiles everything into
// the PDF and sends it. AI results land in local state first (reviewable,
// editable) -- nothing reaches the server until "Save draft" or "Submit
// report" is tapped, same discipline every other AI-draft feature here
// already follows.
function DayReportEditor({ visitDate, onClose }: { visitDate: string; onClose: () => void }) {
  const profile = useSessionStore((s) => s.profile);
  const { data: report, isLoading, isError: reportReadFailed, isFetching: refreshingReport, refetch: retryReport } = useSveDayReport(visitDate);
  const { data: visits } = useSveVisits();
  const saveDayReport = useSaveSveDayReport();
  const sendReport = useSendSveDayReport();
  const downloadSaved = useDownloadSveDayReportPdf();
  const genFeedback = useGenerateClientFeedback();
  const polish = usePolishManagerNarrative();

  const [entries, setEntries] = useState<SveDayReportEntry[]>([]);
  const [siteSummary, setSiteSummary] = useState('');
  const [siteSummaryAi, setSiteSummaryAi] = useState<string | null>(null);
  const [dayReview, setDayReview] = useState<SveDayReview>({});
  const [editorSection, setEditorSection] = useState<'summary' | 'operations' | 'clients' | 'publish'>('summary');
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [delivery, setDelivery] = useState<{ token: string; managerCount: number; notificationSent: boolean; smsAttempted: number; smsSent: number } | null>(null);
  // Local edit state re-syncs to the server snapshot whenever it's a
  // genuinely different one (a fresh load, or right after a save echoes
  // back what was just persisted) -- derived during render (React's own
  // "adjusting state when a prop changes" pattern) rather than an effect,
  // so it doesn't cost an extra render on every report update.
  const [loadedUpdatedAt, setLoadedUpdatedAt] = useState<string | null>(null);
  const [loadedEntryVersion, setLoadedEntryVersion] = useState('');
  const entryVersion = report?.entries.map((entry) => `${entry.siteVisitId}:${entry.submissionId ?? ''}:${entry.clientName}:${entry.clientContact}:${entry.bookedEstate ?? ''}`).join('|') ?? '';
  if (report && (report.updatedAt !== loadedUpdatedAt || entryVersion !== loadedEntryVersion)) {
    setLoadedEntryVersion(entryVersion);
    if (report.updatedAt !== loadedUpdatedAt) {
      setLoadedUpdatedAt(report.updatedAt);
      setEntries(report.entries);
      setSiteSummary(report.siteSummary ?? '');
      setSiteSummaryAi(report.siteSummaryAi);
      setDayReview(report.dayReview ?? {});
    } else {
      // A new booking or client survey arrived while this draft was open.
      // Keep unsaved manager notes while refreshing source details.
      setEntries((current) => report.entries.map((fresh) => {
        const local = current.find((entry) => entry.siteVisitId === fresh.siteVisitId);
        if (!local) return fresh;
        return {
          ...fresh,
          managerReview: local.managerReview,
          managerNotesAi: local.managerNotesAi,
          noShowFollowUp: local.noShowFollowUp,
          aiFeedbackSummary: local.submissionId === fresh.submissionId ? local.aiFeedbackSummary : null,
        };
      }));
    }
  }

  if (isLoading || !report) {
    return (
      <div>
        <button type="button" className={styles.copyBtn} onClick={onClose}>
          <ArrowLeft className="size-4" aria-hidden="true" /> Back to day reports
        </button>
        {reportReadFailed ? <>
          <p className={styles.reportError} role="alert">Could not verify the full Day Report. Please retry.</p>
          <button type="button" className={styles.copyBtn} disabled={refreshingReport} onClick={() => void retryReport()}>Retry Day Report</button>
        </> : <p className={styles.emptyMsg}>Loading…</p>}
      </div>
    );
  }

  const reportId = report.id;

  function updateEntry(i: number, patch: Partial<SveDayReportEntry>) {
    setEntries((prev) => prev.map((e, idx) => (idx === i ? { ...e, ...patch } : e)));
  }

  async function generateFeedbackFor(i: number) {
    setError(null);
    const entry = entries[i];
    const submission = (visits ?? []).find((v) => v.submission?.id === entry.submissionId)?.submission;
    if (!submission) return;
    try {
      const text = await genFeedback.mutateAsync(submission);
      updateEntry(i, { aiFeedbackSummary: text });
    } catch (e) {
      setError(friendlyError(e, 'Could not generate feedback'));
    }
  }

  async function polishClientNotes(i: number) {
    setError(null);
    const digest = reviewDigest(entries[i].managerReview);
    if (!digest) return;
    try {
      const text = await polish.mutateAsync({ scope: 'client', rawNotes: digest });
      updateEntry(i, { managerNotesAi: text });
    } catch (e) {
      setError(friendlyError(e, 'Could not polish notes'));
    }
  }

  function updateReviewAnswer(i: number, key: string, value: string | number) {
    setEntries((prev) => prev.map((e, idx) => (idx === i ? { ...e, managerReview: { ...(e.managerReview ?? {}), [key]: value } } : e)));
  }

  // attendance lives on the real site_visits row, not this report's own
  // entries jsonb -- read it live from the already-loaded visits list.
  function attendedFor(siteVisitId: string): boolean | null {
    return (visits ?? []).find((v) => v.siteVisit.id === siteVisitId)?.siteVisit.attended ?? null;
  }

  async function polishDaySummary() {
    setError(null);
    if (!siteSummary.trim()) return;
    try {
      const text = await polish.mutateAsync({ scope: 'day', rawNotes: siteSummary });
      setSiteSummaryAi(text);
    } catch (e) {
      setError(friendlyError(e, 'Could not polish summary'));
    }
  }

  function currentPatch() {
    return { entries, siteSummary: siteSummary || null, siteSummaryAi, dayReview, preparedBy: profile?.key ?? undefined, preparedByName: profile?.name ?? undefined };
  }

  async function saveDraft() {
    setError(null);
    setSavedNote(null);
    try {
      await saveDayReport.mutateAsync({ id: reportId, patch: currentPatch() });
      setSavedNote('Draft saved.');
    } catch (e) {
      setError(friendlyError(e, 'Could not save'));
    }
  }

  async function submitReport() {
    setError(null);
    setSavedNote(null);
    setDelivery(null);
    try {
      const saved = await saveDayReport.mutateAsync({ id: reportId, patch: currentPatch() });
      setDelivery(await sendReport.mutateAsync(saved));
    } catch (e) {
      setError(friendlyError(e, 'Could not send report'));
    }
  }

  const busy = genFeedback.isPending || polish.isPending || saveDayReport.isPending || sendReport.isPending;
  // v1's own real gate (index.html:15366-15368, canGenerate): every client
  // visited that day must actually be reviewed, and the day summary must
  // actually be filled in, before the report can go to Management --
  // matches the "zero room for error" bar rather than letting a half-done
  // report out the door just because the button happened to be tappable.
  // Real user ask (Phase B): attendance is part of the same "every client
  // must be reviewed" discipline this gate already enforces -- a report
  // can't go to Management until the site manager has marked who actually
  // showed up vs. who just booked.
  const publishBlocker = svePublishReadiness(
    { entries, siteSummary, dayReview },
    Object.fromEntries(entries.map((entry) => [entry.siteVisitId, attendedFor(entry.siteVisitId) === true ? 'attended' : attendedFor(entry.siteVisitId) === false ? 'no-show' : 'unconfirmed'])),
  );
  const isPublished = report.status === 'sent';
  const canSubmit = !isPublished && publishBlocker === null && !reportReadFailed && !refreshingReport;

  return (
    <div className={styles.card}>
      <div className={styles.row}>
        <div className={styles.rowMain}>
          <div className={styles.name}>{fmtLongDate(visitDate)}</div>
          <div className={styles.meta}>
            {report.site} · {entries.length} client{entries.length === 1 ? '' : 's'} · {report.status === 'sent' ? 'Published' : 'Draft'}
          </div>
        </div>
        <button type="button" className={styles.copyBtn} onClick={onClose}>
          <ArrowLeft className="size-4" aria-hidden="true" /> Back to day reports
        </button>
      </div>

      <nav className={styles.editorLayers} aria-label="Day report sections">
        {([
          ['summary', 'Overview'],
          ['operations', 'Operations'],
          ['clients', `Clients (${entries.length})`],
          ['publish', 'Review & publish'],
        ] as const).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={editorSection === key} className={editorSection === key ? styles.editorLayerOn : ''} onClick={() => setEditorSection(key)}>{label}</button>
        ))}
      </nav>

      <div className={styles.detail}>
        {reportReadFailed && <>
          <p className={styles.reportError} role="alert">Could not verify the latest bookings. Your unsaved edits are still here.</p>
          <button type="button" className={styles.copyBtn} disabled={refreshingReport} onClick={() => void retryReport()}>Retry Day Report</button>
        </>}
        {error && <p className={styles.reportError}>{error}</p>}
        {savedNote && <p className={styles.reportSentNote}>{savedNote}</p>}
        <div className={styles.editorSaveBar}>
          <span>{isPublished ? 'This report is published. Download the original PDF from Review & publish.' : 'Changes stay on this page until you save the draft.'}</span>
          {!isPublished && <button type="button" className={styles.reportCancelBtn} disabled={busy || reportReadFailed || refreshingReport} onClick={saveDraft}>{saveDayReport.isPending ? 'Saving…' : 'Save draft'}</button>}
        </div>

        {editorSection === 'summary' && <section aria-label="Visit overview">
        {report.weeklyVisitForm && (() => {
          const wvf = report.weeklyVisitForm;
          const totalSpent = wvf.vehicleRentalAct + wvf.driversTipAct + wvf.fuelAct + wvf.refreshmentAct + wvf.tntAct;
          const attendedCount = entries.filter((e) => attendedFor(e.siteVisitId) === true).length;
          const perAttended = attendedCount > 0 ? totalSpent / attendedCount : null;
          return (
            <div className={styles.budgetBox}>
              <div className={styles.reportHead}>Site Visit Authorization · {wvf.status === 'Finalized' && wvf.approvedBy ? 'Management-approved actual' : 'Recorded actual awaiting Management approval'}</div>
              <div className={styles.budgetStats}>
                <div>
                  <div className={styles.budgetStatVal}>{fmtGHS(totalSpent)}</div>
                  <div className={styles.budgetStatLbl}>{wvf.status === 'Finalized' && wvf.approvedBy ? 'Approved actual' : 'Provisional actual'}</div>
                </div>
                <div>
                  <div className={styles.budgetStatVal}>{wvf.status === 'Finalized' && wvf.approvedBy && perAttended !== null ? fmtGHS(perAttended) : '—'}</div>
                  <div className={styles.budgetStatLbl}>Approved cost per attendee{attendedCount > 0 ? ` (${attendedCount})` : ''}</div>
                </div>
              </div>
              <div className={styles.budgetBreakdown}>
                <div className={styles.budgetBreakdownRow}>
                  <span className={styles.budgetBreakdownLabel}>Vehicle rental</span>
                  <span className={styles.budgetBreakdownValue}>{fmtGHS(wvf.vehicleRentalAct)}</span>
                </div>
                <div className={styles.budgetBreakdownRow}>
                  <span className={styles.budgetBreakdownLabel}>Driver&apos;s tip</span>
                  <span className={styles.budgetBreakdownValue}>{fmtGHS(wvf.driversTipAct)}</span>
                </div>
                <div className={styles.budgetBreakdownRow}>
                  <span className={styles.budgetBreakdownLabel}>Fuel</span>
                  <span className={styles.budgetBreakdownValue}>{fmtGHS(wvf.fuelAct)}</span>
                </div>
                <div className={styles.budgetBreakdownRow}>
                  <span className={styles.budgetBreakdownLabel}>Refreshment</span>
                  <span className={styles.budgetBreakdownValue}>{fmtGHS(wvf.refreshmentAct)}</span>
                </div>
                <div className={styles.budgetBreakdownRow}>
                  <span className={styles.budgetBreakdownLabel}>T&amp;T</span>
                  <span className={styles.budgetBreakdownValue}>{fmtGHS(wvf.tntAct)}</span>
                </div>
              </div>
              <SiteVisitRouteLink prefetch={false} className={styles.copyBtn} href={`/dashboard/site-visit-authorization?date=${visitDate}`}>Open shared authorization and expenses</SiteVisitRouteLink>
            </div>
          );
        })()}

        <div className={styles.reportHead}>Site manager&apos;s summary of the day</div>
        <textarea
          className={styles.reportTextarea}
          rows={4}
          placeholder="What happened on site today, overall — turnout, mood, anything Management should know"
          value={siteSummary}
          onChange={(e) => setSiteSummary(e.target.value)}
        />
        <div className={styles.reportActions}>
          <button type="button" className={styles.reportCancelBtn} disabled={polish.isPending || !siteSummary.trim()} onClick={polishDaySummary}>
            {polish.isPending ? 'Polishing…' : (<span className="inline-flex items-center gap-1"><Sparkles className="size-4" aria-hidden="true" /> Polish with AI</span>)}
          </button>
        </div>
        {siteSummaryAi && (
          <div className={styles.aiResultBox}>
            <div className={styles.aiResultLabel}>AI-polished version (this is what goes in the PDF)</div>
            <p className={styles.aiResultText}>{siteSummaryAi}</p>
          </div>
        )}
        </section>}

        {editorSection === 'operations' && <section aria-label="Site manager operations review">
        <div className={styles.reportHead} style={{ marginTop: 18 }}>Site manager&apos;s operations review</div>
        <p className={styles.reportHint}>Your first-hand record of transport, site conditions, incidents and follow-up. Enter “None” where no issue occurred. This remains separate from each client&apos;s own survey.</p>
        <div className={styles.reviewGrid}>
          <label className={styles.reviewFieldLabel}>Departure time<input className={styles.select} type="time" value={dayReview.departureTime ?? ''} onChange={(e) => setDayReview((prev) => ({ ...prev, departureTime: e.target.value }))} /></label>
          <label className={styles.reviewFieldLabel}>Return time<input className={styles.select} type="time" value={dayReview.returnTime ?? ''} onChange={(e) => setDayReview((prev) => ({ ...prev, returnTime: e.target.value }))} /></label>
          <label className={styles.reviewFieldLabel}>Vehicle condition<select className={styles.select} value={dayReview.vehicleCondition ?? ''} onChange={(e) => setDayReview((prev) => ({ ...prev, vehicleCondition: e.target.value }))}><option value="">Choose</option><option>Clean and roadworthy</option><option>Acceptable, minor issue</option><option>Needs attention</option><option>Company vehicle not used</option></select></label>
          <label className={styles.reviewFieldLabel}>Air conditioning<select className={styles.select} value={dayReview.airConditioning ?? ''} onChange={(e) => setDayReview((prev) => ({ ...prev, airConditioning: e.target.value }))}><option value="">Choose</option><option>Working</option><option>Not working</option><option>Not available</option><option>Not applicable</option></select></label>
        </div>
        {([
          ['siteReadiness', 'Site condition and readiness', 'What did clients see on arrival? Include access roads, plot markings, presentation and any constraints.'],
          ['operationalChallenges', 'Operational challenges', 'Record delays, transport or logistics issues, or write None.'],
          ['clientComplaints', 'Client complaints and recurring themes', 'Summarize the issues raised across clients, or write None.'],
          ['safetyIncidents', 'Safety or security incidents', 'Record facts and immediate response, or write None.'],
          ['resolutions', 'Actions taken on the day', 'Who handled each issue and what was done?'],
          ['teamObservations', 'Staff and service observations', 'Record service quality and coordination without guessing client intent.'],
          ['nextActions', 'Follow-up plan and owners', 'What happens next, who owns it, and when?'],
        ] as const).map(([key, label, placeholder]) => (
          <label key={key} className={styles.reviewFieldLabel}>{label}{['siteReadiness', 'operationalChallenges', 'nextActions'].includes(key) ? ' *' : ''}
            <textarea className={styles.reportTextarea} rows={2} placeholder={placeholder} value={dayReview[key] ?? ''} onChange={(e) => setDayReview((prev) => ({ ...prev, [key]: e.target.value }))} />
          </label>
        ))}
        </section>}

        {editorSection === 'clients' && <section aria-label="Client reviews">
        <div className={styles.reportHead} style={{ marginTop: 18 }}>
          Client-by-client
        </div>
        {entries.map((entry, i) => (
          <div key={entry.siteVisitId} className={styles.clientCard}>
            <div className={styles.name}>{entry.clientName}</div>
            <div className={styles.meta}>{entry.clientContact}</div>
            {entry.bookedEstate !== undefined && <div className={styles.meta}>Booked estate: {entry.bookedEstate ?? 'Not confirmed'}</div>}

            <p className={styles.reportHint}>Attendance: {attendedFor(entry.siteVisitId) === true ? 'Attended' : attendedFor(entry.siteVisitId) === false ? 'Did not attend' : 'Not confirmed'}. Change this in Client feedback.</p>

            <SiteVisitRouteLink prefetch={false} className={styles.copyBtn} href={`/dashboard/site-visits/${encodeURIComponent(entry.siteVisitId)}`}>
              Open booking to correct or cancel it
            </SiteVisitRouteLink>

            {attendedFor(entry.siteVisitId) === false ? (
              <label className={styles.reviewFieldLabel}>Rescheduling follow-up
                <textarea
                  className={styles.reportTextarea}
                  rows={2}
                  placeholder="Record whether the client replied, who will contact them, and the next step. No visit assessment is needed."
                  value={entry.noShowFollowUp ?? ''}
                  onChange={(event) => updateEntry(i, { noShowFollowUp: event.target.value })}
                />
              </label>
            ) : entry.submissionId ? (
              <>
                <div className={styles.reportActions} style={{ marginTop: 8 }}>
                  <button type="button" className={styles.reportCancelBtn} disabled={genFeedback.isPending} onClick={() => generateFeedbackFor(i)}>
                    {genFeedback.isPending ? 'Analyzing…' : entry.aiFeedbackSummary ? 'Regenerate AI feedback' : (<span className="inline-flex items-center gap-1"><Sparkles className="size-4" aria-hidden="true" /> Generate AI feedback</span>)}
                  </button>
                </div>
                {entry.aiFeedbackSummary && (
                  <div className={styles.aiResultBox}>
                    <div className={styles.aiResultLabel}>What the AI found in this client&apos;s feedback</div>
                    <p className={styles.aiResultText}>{entry.aiFeedbackSummary}</p>
                  </div>
                )}
              </>
            ) : (
              <p className={styles.reportHint}>No feedback survey submitted for this client.</p>
            )}

            {attendedFor(entry.siteVisitId) !== false && <div className={styles.clientNotesLabel}>Your debrief on this client</div>}
            {attendedFor(entry.siteVisitId) !== false && SVE_REVIEW_QUESTIONS.map((q) => (
              <div key={q.key} className={styles.reviewField}>
                <label className={styles.reviewFieldLabel}>{q.label}</label>
                {q.type === 'rating' && (
                  <div className={styles.starRow}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        className={`${styles.starBtn} ${Number(entry.managerReview?.[q.key] ?? 0) >= n ? styles.starBtnOn : ''}`}
                        onClick={() => updateReviewAnswer(i, q.key, n)}
                        aria-label={`${n} star${n === 1 ? '' : 's'}`}
                      >
                        <Star className="size-4" fill={Number(entry.managerReview?.[q.key] ?? 0) >= n ? 'currentColor' : 'none'} aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                )}
                {q.type === 'select' && (
                  <select className={styles.select} value={String(entry.managerReview?.[q.key] ?? '')} onChange={(e) => updateReviewAnswer(i, q.key, e.target.value)}>
                    <option value="">— Select —</option>
                    {q.options.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                )}
                {q.type === 'textarea' && (
                  <textarea
                    className={styles.reportTextarea}
                    rows={2}
                    placeholder="Optional"
                    value={String(entry.managerReview?.[q.key] ?? '')}
                    onChange={(e) => updateReviewAnswer(i, q.key, e.target.value)}
                  />
                )}
              </div>
            ))}
            {attendedFor(entry.siteVisitId) !== false && <div className={styles.reportActions}>
              <button type="button" className={styles.reportCancelBtn} disabled={polish.isPending || !reviewIsAnswered(entry.managerReview)} onClick={() => polishClientNotes(i)}>
                {polish.isPending ? 'Composing…' : (<span className="inline-flex items-center gap-1"><Sparkles className="size-4" aria-hidden="true" /> Compose with AI</span>)}
              </button>
            </div>}
            {attendedFor(entry.siteVisitId) !== false && entry.managerNotesAi && (
              <div className={styles.aiResultBox}>
                <div className={styles.aiResultLabel}>AI-composed narrative (this is what goes in the PDF)</div>
                <p className={styles.aiResultText}>{entry.managerNotesAi}</p>
              </div>
            )}
          </div>
        ))}
        {entries.length === 0 && <p className={styles.emptyMsg}>No site visits were logged for this day.</p>}
        </section>}

        {editorSection === 'publish' && <section aria-label="Review and publish report">
        {!isPublished && publishBlocker && entries.length > 0 && (
          <p className={styles.reportHint}>{publishBlocker} No-shows can have a rescheduling note instead of a visit assessment.</p>
        )}
        <div className={styles.reportActions} style={{ marginTop: 18 }}>
          <button type="button" className={styles.reportCancelBtn} disabled={downloadSaved.isPending} onClick={() => downloadSaved.mutate(report)}>
            {downloadSaved.isPending ? 'Preparing PDF…' : 'Download saved report PDF'}
          </button>
          {!isPublished && <button type="button" className={styles.reportSendBtn} disabled={busy || !canSubmit} onClick={submitReport}>
            {sendReport.isPending ? 'Sending…' : 'Submit report'}
          </button>}
        </div>
        {downloadSaved.error && <p role="alert" className={styles.reportError}>Could not download the saved report PDF. Please try again.</p>}
        {delivery && (
          <div className={delivery.smsSent < delivery.smsAttempted || !delivery.notificationSent ? styles.smsWarning : styles.reportSentNote} role="status">
            <strong>Report published.</strong> Management in-app: {delivery.notificationSent ? `sent to ${delivery.managerCount}` : 'not confirmed'}.
            {' '}SMS: {delivery.smsSent} of {delivery.smsAttempted} accepted by the provider{delivery.smsAttempted === 0 ? ' (no Management number available)' : ''}.
            {' '}<a href={`${APP_ORIGIN}/sve-report/${delivery.token}`} target="_blank" rel="noreferrer">Open report link</a> to share it directly if needed.
          </div>
        )}
        {report.status === 'sent' && !delivery && <p className={styles.reportSentNote}>Report published. Earlier SMS delivery was not recorded here.</p>}
        </section>}
      </div>
    </div>
  );
}

