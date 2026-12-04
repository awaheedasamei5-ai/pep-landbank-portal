"use client";

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowUpRight, CircleAlert, ClipboardCheck } from 'lucide-react';
import { useSessionStore } from '../../../auth/useSessionStore';
import { getDataSource } from '../../../data/source';
import type { SiteVisit, WeeklyVisitForm } from '../../../types/domain';
import { costTotal, fmtLongDate } from '../lib/siteVisitAuthLogic';
import styles from './SiteVisitCostReviewScreen.module.css';

type ReviewKind = 'missing' | 'estimate' | 'upcoming' | 'actual' | 'approval' | 'legacy' | 'complete';
type ReviewRow = { date: string; visits: SiteVisit[]; form: WeeklyVisitForm | null; kind: ReviewKind };

function amount(form: WeeklyVisitForm | null, kind: 'estimate' | 'actual') {
  if (!form) return 0;
  return costTotal(form, kind === 'estimate' ? 'Est' : 'Act');
}

function classify(form: WeeklyVisitForm | null, date: string, today: string): ReviewKind {
  if (!form) return 'missing';
  if (form.status === 'Finalized') return form.actualSubmittedAt ? 'complete' : 'legacy';
  if (form.actualSubmittedAt) return 'approval';
  if (!form.estimateApprovedAt) return 'estimate';
  return date > today ? 'upcoming' : 'actual';
}

const labels: Record<ReviewKind, string> = {
  missing: 'Estimate not started', estimate: 'Estimate needs review', upcoming: 'Approved · visit upcoming',
  actual: 'Actual spending needed', approval: 'Actual awaiting approval',
  legacy: 'Legacy actual unconfirmed', complete: 'Actual approved',
};

function buildRows(forms: WeeklyVisitForm[], visits: SiteVisit[], today: string) {
  const isDated = (date: string | null | undefined): date is string => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date);
  const active = visits.filter((visit) => !visit.deletedAt && isDated(visit.visitDate));
  const byDate = new Map<string, SiteVisit[]>();
  for (const visit of active) byDate.set(visit.visitDate, [...(byDate.get(visit.visitDate) ?? []), visit]);
  const datedForms = forms.filter((form) => isDated(form.visitDate));
  const undatedLegacy = forms.filter((form) => !isDated(form.visitDate) && form.status === 'Finalized' && !form.actualSubmittedAt);
  const formByDate = new Map(datedForms.map((form) => [form.visitDate, form]));
  const dates = new Set([...byDate.keys(), ...datedForms.filter((form) => form.status === 'Finalized' || amount(form, 'estimate') > 0 || amount(form, 'actual') > 0).map((form) => form.visitDate)]);
  const rows = [...dates].map((date): ReviewRow => {
    const form = formByDate.get(date) ?? null;
    return { date, form, visits: byDate.get(date) ?? [], kind: classify(form, date, today) };
  }).sort((a, b) => b.date.localeCompare(a.date));
  const emptyHistoricalCount = forms.filter((form) => !byDate.has(form.visitDate) && form.status === 'Open' && amount(form, 'estimate') === 0 && amount(form, 'actual') === 0).length;
  return { rows, undatedLegacy, emptyHistoricalCount };
}

export function SiteVisitCostReviewScreen() {
  const profile = useSessionStore((state) => state.profile);
  const demoMode = useSessionStore((state) => state.demoMode);
  const [filter, setFilter] = useState<'action' | 'all' | 'legacy'>('action');
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['siteVisitCostReview', demoMode],
    enabled: profile?.role === 'manager',
    queryFn: async () => {
      const source = getDataSource(demoMode);
      const [forms, visits] = await Promise.all([source.weeklyVisitForms.listAll(), source.siteVisits.listAll()]);
      return { forms, visits };
    },
  });
  const today = new Date().toISOString().slice(0, 10);
  const { rows, undatedLegacy, emptyHistoricalCount } = useMemo(() => buildRows(data?.forms ?? [], data?.visits ?? [], today), [data, today]);
  const needsAction = rows.filter((row) => row.kind === 'missing' || row.kind === 'estimate' || row.kind === 'actual' || row.kind === 'approval' || row.kind === 'legacy');
  const visible = filter === 'all' ? rows : filter === 'legacy' ? rows.filter((row) => row.kind === 'legacy') : needsAction;

  return <main className={styles.wrap}>
    <Link href="/dashboard/site-visit-authorization" className={styles.back}><ArrowLeft size={16} /> Authorization calendar</Link>
    <div className={styles.heading}>
      <div><p className={styles.eyebrow}>Management · Site visits</p><h1>Cost review</h1><p>Review estimates before visits and actual spending afterward. Open a date to make a decision.</p></div>
      <ClipboardCheck size={30} aria-hidden="true" />
    </div>
    {profile?.role !== 'manager' ? <section className={styles.notice}>This review queue is available to Management. Staff can prepare costs in the authorization calendar.</section> : <>
      {isLoading && <p role="status">Loading visit costs…</p>}
      {error && <section role="alert" className={styles.notice}>Could not load the review queue. <button type="button" onClick={() => void refetch()}>Try again</button></section>}
      {data && <>
        <div className={styles.metrics}>
          <div><strong>{needsAction.length}</strong><span>Dated visits needing action</span></div>
          <div><strong>{rows.filter((row) => row.kind === 'approval').length}</strong><span>Actuals awaiting approval</span></div>
          <div><strong>{rows.filter((row) => row.kind === 'legacy').length + undatedLegacy.length}</strong><span>Legacy records to inspect</span></div>
        </div>
        {(rows.some((row) => row.kind === 'legacy') || undatedLegacy.length > 0) && <div className={styles.warning}><CircleAlert size={18} /><span>Older finalized forms with no submitted actual cost are shown for inspection. Their amounts are not treated as verified zero-cost visits.</span></div>}
        <div className={styles.filters} aria-label="Review filters">
          {([['action', 'Needs action'], ['all', 'All relevant dates'], ['legacy', 'Legacy review']] as const).map(([value, label]) =>
            <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}
        </div>
        <div className={styles.list}>
          {undatedLegacy.length > 0 && <section className={styles.undated} aria-label="Undated legacy forms">
            <h2>Undated legacy forms</h2><p>These forms have a week but no visit date. They cannot safely open a day for approval until their source records are reconciled.</p>
            {undatedLegacy.map((form) => <div key={form.id} className={styles.undatedRow}>
              <strong>Week of {form.weekStart}</strong><span>Estimate GHS {amount(form, 'estimate').toLocaleString('en-GH')} · Actual unconfirmed</span><code>Reference {form.id.slice(0, 8)}</code>
            </div>)}
          </section>}
          {visible.map((row) => <Link key={row.date} className={styles.row} href={`/dashboard/site-visit-authorization?date=${row.date}`}>
            <div className={styles.rowMain}><strong>{fmtLongDate(row.date)}</strong><span>{row.visits.length} active booking{row.visits.length === 1 ? '' : 's'} · {row.form?.siteManagerName || 'Site manager not recorded'}</span></div>
            <div className={styles.money}><span>Estimate GHS {amount(row.form, 'estimate').toLocaleString('en-GH')}</span><span>Actual {row.kind === 'complete' || row.kind === 'approval' ? `GHS ${amount(row.form, 'actual').toLocaleString('en-GH')}` : 'not approved'}</span></div>
            <span className={`${styles.status} ${row.kind === 'legacy' ? styles.legacy : ''}`}>{labels[row.kind]}</span><ArrowUpRight size={17} aria-hidden="true" />
          </Link>)}
          {visible.length === 0 && undatedLegacy.length === 0 && <p className={styles.empty}>No dates match this filter.</p>}
        </div>
        {emptyHistoricalCount > 0 && <p className={styles.footnote}>{emptyHistoricalCount} empty historical forms without active bookings are excluded from this working list. No records were deleted.</p>}
      </>}
    </>}
  </main>;
}
