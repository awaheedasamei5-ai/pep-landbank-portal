"use client";

import { useDeferredValue, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useGhanaBusinessDay } from '../../../shared/hooks/useGhanaBusinessDay';
import { usePipelineRegister } from '../../../shared/hooks/useScopedActivity';
import { pipelineVisitRange, pipelineVisitReturnHref } from '../../../shared/lib/pipelineVisitsLink';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Building2, CalendarDays, ClipboardList, Download, MessageSquareText, Plus } from 'lucide-react';
import { SiteVisitRouteLink } from '../components/SiteVisitRouteLink';
import { requireSupabase } from '@/lib/supabase.client';
import { useSessionStore } from '../../../auth/useSessionStore';
import { Icon } from '../../../shared/ui/Icon';
import { PipePill, PipePillStrip } from '../../../shared/ui/PipePill';
import { PeriodFilterBar } from '../../../shared/ui/PeriodFilterBar';
import { inPeriodRange, usePeriodFilter } from '../../../shared/lib/periodFilter';
import { useStaffDirectory } from '../../memos/hooks/useMemos';
import { visitDestinationLabel } from '../../../shared/lib/estates';
import { nextVisitSlotMs, visitSlotClock } from '../lib/nextVisitSlot';
import { useMobileVisitSlotClock } from '../hooks/useMobileVisitSlotClock';
import { useAllSiteVisits, useCancelSiteVisit } from '../hooks/useSiteVisits';
import { useDownloadSiteVisitFormPdf } from '../hooks/useSiteVisitFormPdf';
import { allPages } from '../lib/reportPaging';
import { belongsToPersonalVisitPool, matchesPersonalVisitCharge, visitClientPool, visitClientPoolLabels, type VisitClientPool } from '../lib/visitClientPool';
import { leadDestination } from '../lib/leadDestination';
import { homeUpcomingVisitsWindow, isUpcomingRegisterVisit } from "../lib/upcomingVisitWindow";
import { visitRegisterReadiness, visitRegisterScope } from '../lib/visitRegisterReadiness';
import styles from './SiteVisitsScreen.module.css';

const visitDateLabel = new Intl.DateTimeFormat('en-GH', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});

function formatVisitDate(value: string): string {
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) ? visitDateLabel.format(date) : value;
}

// Real production table (site_visits) is agent-scoped by RLS exactly like
// leads/payments for a plain agent -- listForAgent() already enforces it
// server-side. Management additionally gets a company-wide, per-staff
// "site visit records" view here (real site_visits.view_all/Management RLS
// lets listAll() return every row -- same fact useWeekSiteVisits/Reports
// already rely on), same isMaster-style widening Master Pipeline got
// rather than a second bespoke screen.
export function SiteVisitsScreen() {
  const profile = useSessionStore((s) => s.profile);
  const [urlFilters] = useSearchParams();
  const pipelineRange = pipelineVisitRange(urlFilters);
  const fromHomeUpcoming = !pipelineRange && urlFilters.get("view") === "upcoming-week";
  const pipelineStaff = pipelineRange && profile?.role === 'manager' ? urlFilters.get('agent') : null;
  return <ScopedSiteVisitsScreen
    key={`${visitRegisterScope(profile?.key, profile?.role, pipelineRange, pipelineStaff)}:${fromHomeUpcoming}`}
    fromHomeUpcoming={fromHomeUpcoming}
    pipelineRange={pipelineRange}
    pipelineCohort={urlFilters.get("balanceScope") === "added"}
    pipelineStaff={pipelineStaff}
  />;
}

function ScopedSiteVisitsScreen({ pipelineRange, pipelineStaff, fromHomeUpcoming, pipelineCohort }: {
  pipelineCohort: boolean;
  fromHomeUpcoming: boolean;
  pipelineRange: ReturnType<typeof pipelineVisitRange>;
  pipelineStaff: string | null;
}) {
  const navigate = useNavigate();
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const isManager = profile?.role === 'manager';
  const fromPipeline = pipelineRange !== null;
  const pipelineRegister = usePipelineRegister(isManager ? 'master' : 'staff', !!pipelineRange);
  const pipelineLeadIds = useMemo(() => pipelineRange && pipelineRegister.data
    ? new Set(pipelineRegister.data.filter(lead=>!pipelineStaff || lead.agent===pipelineStaff).map(lead=>lead.id)) : null,
    [pipelineRange?.from, pipelineRange?.to, pipelineRegister.data, pipelineStaff]);
  // Real user ask (2026-09-11): "give all staff full access to the site
  // visit experience app" -- was manager + elias/emmanuel/elizabeth only,
  // same leftover-pilot scope SveManagementScreen's own gate had, opened
  // the same way (see that screen's comment for the matching RLS fix).
  const hasSveAccess = !!profile;
  const companyBookingAccess = useQuery({
    queryKey: ['site-visit-booking-company-access', profile?.key],
    enabled: !!profile?.key && !demoMode && !isManager,
    retry: false,
    queryFn: async () => {
      const db = requireSupabase();
      const [view, create] = await Promise.all([
        db.rpc('has_permission', { p_key: 'company_leads.view' }),
        db.rpc('has_permission', { p_key: 'company_leads.create' }),
      ]);
      if (view.error) throw view.error;
      return { view: view.data === true, create: view.data === true && !create.error && create.data === true };
    },
  });
  const canBookCompany = demoMode || isManager || companyBookingAccess.data?.view === true;
  const canCreateCompanyLead = demoMode || isManager || companyBookingAccess.data?.create === true;
  const [queueFilter, setQueueFilter] = useState<'all' | 'upcoming' | 'attendance' | 'rescheduled'>(fromHomeUpcoming ? 'upcoming' : 'all');
  const today = useGhanaBusinessDay();
  const homeUpcoming = fromHomeUpcoming && queueFilter === 'upcoming';
  const homeWindow = homeUpcoming ? {
    ...homeUpcomingVisitsWindow(today), staffKey: isManager ? null : (profile?.key ?? ""),
  } : undefined;
  const all = useAllSiteVisits({ upcoming: homeWindow });
  const { data: visits } = all;
  const myVisitCosts = useQuery({
    queryKey: ['mySiteVisitCosts', profile?.key],
    enabled: !!profile?.key && !demoMode && !isManager && !homeUpcoming && !fromPipeline,
    queryFn: async () => {
      return allPages<{ visit_id: string; amount: number; charge_pool: string; charge_agent_key: string | null }>(
        'staff-pipeline visit costs', (row) => row.visit_id, (from, to, exact) => requireSupabase()
          .from('site_visit_cost_allocations').select('visit_id,amount,charge_pool,charge_agent_key', exact ? {count:'exact'} : undefined)
          .eq('charge_pool','personal').eq('charge_agent_key',profile!.key).order('visit_id').range(from,to),
      );
    },
  });
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const linkedLeadIds = useMemo(() => [...new Set((visits ?? []).filter(visit=>expanded.has(visit.id)).map((visit) => visit.leadId).filter((id): id is string => !!id))].sort(), [visits, expanded]);
  const leadOwners = useQuery({
    queryKey: ['site-visit-lead-owners', profile?.key, profile?.role, linkedLeadIds],
    enabled: !!profile?.key && !demoMode && linkedLeadIds.length > 0,
    queryFn: async () => {
      const owners: Record<string, string> = {};
      for (let index = 0; index < linkedLeadIds.length; index += 100) {
        const { data, error } = await requireSupabase().from('leads').select('id,agent_key').in('id', linkedLeadIds.slice(index, index + 100));
        if (error) throw error;
        for (const lead of data ?? []) if (lead.agent_key) owners[lead.id] = lead.agent_key;
      }
      return owners;
    },
  });
  const { data: staff } = useStaffDirectory();
  const downloadPdf = useDownloadSiteVisitFormPdf({verifyFresh:true});
  const cancelVisit = useCancelSiteVisit();
  const [staffFilter, setStaffFilter] = useState('');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [outcomeFilter, setOutcomeFilter] = useState('all');
  const showingCancelled = outcomeFilter === 'cancelled';
  const cancelled = useAllSiteVisits({ cancelled:true, enabled:showingCancelled });
  const register = showingCancelled ? cancelled : all;
  const readiness = visitRegisterReadiness(register, fromPipeline ? pipelineRegister : undefined);
  const registerReady = readiness === 'ready';
  const [registerWindow, setRegisterWindow] = useState({ key:'', limit:24 });
  const [formDownload, setFormDownload] = useState<{visitId:string; status:'preparing'|'started'|'error'} | null>(null);
  const [linkFilter, setLinkFilter] = useState('all');
  const [poolFilter, setPoolFilter] = useState<VisitClientPool | 'all'>('all');
  const [siteFilter, setSiteFilter] = useState('');
  const period = usePeriodFilter(pipelineRange ?? undefined);
  // Real user ask: "site visit... apps, we would be able to delete
  // logged data from our apps and it effects at the other ends of the
  // system in real time." Reuses the existing soft-cancel mutation
  // (Master Spec 9.4: never a hard delete) -- it just had no reachable
  // button anywhere in the app until now.
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const byStaff = useMemo(() => (register.data ?? []).filter(v => (!staffFilter || v.agentKey === staffFilter)
    && (!fromPipeline || (!!v.leadId && !!pipelineLeadIds?.has(v.leadId) && !v.deletedAt && v.attended===true
      && (isManager || visitClientPool(v.clientPool,v.leadId)==='personal')))),
    [register.data, staffFilter, fromPipeline, pipelineLeadIds, isManager]);
  const countable = useMemo(() => (visits ?? []).filter((v) => !staffFilter || v.agentKey === staffFilter), [visits, staffFilter]);
  const queueCounts = {
    upcoming: countable.filter((v) => isUpcomingRegisterVisit(v, today, homeWindow)).length,
    attendance: countable.filter((v) => !v.deletedAt && v.attended === null && v.visitDate < today).length,
    rescheduled: countable.filter((v) => !v.deletedAt && !!v.rescheduledAt).length,
  };
  const scopedVisits = pipelineRange ? byStaff.filter((v) => inPeriodRange(v.visitDate, pipelineRange)) : byStaff;
  const sites = [...new Set(scopedVisits.map((v) => visitDestinationLabel(v.site).trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const q = deferredQuery.trim().toLowerCase();
  const searched = q ? scopedVisits.filter((v) => v.name.toLowerCase().includes(q) || v.contact.includes(q)) : scopedVisits;
  // Real user ask: "the tile list format of the data is not sustainable
  // in the long run... it should be in build in filters where only
  // recent (this month) data or history is shown on the current page."
  // A text search is assumed to mean "find this specific record" --
  // widens automatically past the period filter rather than making
  // someone switch to "All time" first just to find an old visit by name.
  const periodMatches = (pipelineRange || q || queueFilter !== 'all') ? searched : searched.filter((v) => inPeriodRange(v.visitDate, period.range));
  const filtered = periodMatches.filter((v) => {
    const outcome = v.deletedAt ? 'cancelled' : v.attended === true ? 'attended' : v.attended === false ? 'no-show' : 'unconfirmed';
    const matchesQueue = queueFilter === 'all' || (
      queueFilter === 'upcoming' ? isUpcomingRegisterVisit(v, today, homeWindow) :
      queueFilter === 'attendance' ? !v.deletedAt && v.attended === null && v.visitDate < today :
      !v.deletedAt && !!v.rescheduledAt
    );
    return matchesQueue && (outcomeFilter === 'all' || outcomeFilter === outcome) &&
      (linkFilter === 'all' || (linkFilter === 'linked' ? !!v.leadId : !v.leadId)) &&
      (poolFilter === 'all' || poolFilter === visitClientPool(v.clientPool, v.leadId)) &&
      (!siteFilter || visitDestinationLabel(v.site).trim() === siteFilter);
  });

  const visitOrder = (a: (typeof countable)[number], b: (typeof countable)[number]) =>
    a.visitDate.localeCompare(b.visitDate)
    || (a.visitTime ?? '99:99').localeCompare(b.visitTime ?? '99:99')
    || a.id.localeCompare(b.id);
  if (homeUpcoming) filtered.sort(visitOrder);

  const thisMonthKey = today.slice(0, 7);
  const kpis = useMemo(() => {
    const list = countable;
    return {
      total: list.length,
      thisMonth: list.filter((v) => v.visitDate.slice(0, 7) === thisMonthKey).length,
      attended: list.filter((v) => !v.deletedAt && v.attended === true).length,
      unconfirmed: list.filter((v) => !v.deletedAt && v.attended === null && v.visitDate < today).length,
    };
  }, [countable, thisMonthKey, today]);
  const mySpend = useMemo(() => {
    const owned = (visits ?? []).filter((visit) => belongsToPersonalVisitPool(visit, profile?.key) && !visit.deletedAt && visit.attended === true);
    const byId = new Map(owned.map((visit) => [visit.id, visit]));
    const allocated = (myVisitCosts.data ?? []).filter((row) => byId.has(row.visit_id) && matchesPersonalVisitCharge(row, profile?.key));
    return {
      attended: owned.length,
      costed: allocated.length,
      total: allocated.reduce((sum, row) => sum + Number(row.amount || 0), 0),
      thisMonth: allocated.reduce((sum, row) => sum + (byId.get(row.visit_id)?.visitDate.slice(0, 7) === thisMonthKey ? Number(row.amount || 0) : 0), 0),
    };
  }, [visits, profile?.key, myVisitCosts.data, thisMonthKey]);

  const viewKey = JSON.stringify([staffFilter,q,outcomeFilter,linkFilter,poolFilter,siteFilter,queueFilter,period.range]);
  const visibleLimit = registerWindow.key === viewKey ? registerWindow.limit : 24;
  const costsReady = all.isSuccess && myVisitCosts.isSuccess;
  const tools = <nav className={styles.quickActions} aria-label="Site visit analysis">
        {hasSveAccess && (
          <SiteVisitRouteLink className={styles.quickAction} href="/dashboard/site-visits/experience">
            <span className={styles.quickActionIcon}><MessageSquareText size={20} aria-hidden="true" /></span>
            <span className={styles.quickActionCopy}><strong>Experience feedback</strong><small>Client responses and site manager reviews</small></span>
            <ArrowUpRight size={18} className={styles.quickActionArrow} aria-hidden="true" />
          </SiteVisitRouteLink>
        )}
        <SiteVisitRouteLink className={styles.quickAction} href="/dashboard/site-visits/reports">
          <span className={styles.quickActionIcon}><ClipboardList size={20} aria-hidden="true" /></span>
          <span className={styles.quickActionCopy}><strong>Visit reports</strong><small>Attendance, trends and downloadable PDF</small></span>
          <ArrowUpRight size={18} className={styles.quickActionArrow} aria-hidden="true" />
        </SiteVisitRouteLink>
        <SiteVisitRouteLink className={styles.quickAction} href="/dashboard/site-visits/duties">
          <span className={styles.quickActionIcon}><CalendarDays size={20} aria-hidden="true" /></span>
          <span className={styles.quickActionCopy}><strong>Manager duties, reports & leave</strong><small>Confirmed duties, backup cover, visit reports and earned leave</small></span>
          <ArrowUpRight size={18} className={styles.quickActionArrow} aria-hidden="true" />
        </SiteVisitRouteLink>
      </nav>;
  const spending = !isManager && !demoMode && !homeUpcoming && !fromPipeline && <section className={styles.mySpend} aria-label="My site visit spending">
        <div><p className={styles.mySpendEyebrow}>My pipeline</p><h2>Approved spending on my pipeline visits</h2><p>Company Lead visits stay in the register for follow-up but are not charged to staff. Unlinked and unverified visits are also excluded here.</p></div>
        <div className={styles.mySpendNumbers}>
          <div><span>This month</span><strong>{!costsReady ? (all.isError || myVisitCosts.isError ? 'Unavailable' : 'Loading…') : `GHS ${mySpend.thisMonth.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}</strong></div>
          <div><span>All recorded dates</span><strong>{!costsReady ? (all.isError || myVisitCosts.isError ? 'Unavailable' : 'Loading…') : `GHS ${mySpend.total.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}</strong></div>
          <div><span>Costed visits</span><strong>{costsReady ? `${mySpend.costed} of ${mySpend.attended}` : '—'}</strong></div>
        </div>
        {myVisitCosts.error && <p role="alert">Could not load approved visit costs. <button type="button" className={styles.clearBtn} onClick={() => void myVisitCosts.refetch()}>Retry costs</button></p>}
        <SiteVisitRouteLink className={styles.mySpendLink} href="/dashboard/site-visits/reports">Explore my visit report <ArrowUpRight size={16} aria-hidden="true" /></SiteVisitRouteLink>
      </section>;
  const visitTotals = isManager && !homeUpcoming && !fromPipeline && all.isSuccess && (
        <>
          <div className={styles.kpiWrap}>
            <PipePillStrip>
              <PipePill tone="blue" value={kpis.total} label="Visit records" />
              <PipePill tone="green" value={kpis.thisMonth} label="This month" />
              <PipePill tone="gold" value={kpis.attended} label="Attended" />
              <PipePill tone="orange" value={kpis.unconfirmed} label="Past attendance unconfirmed" />
            </PipePillStrip>
          </div>
        </>
      );
  return (
    <div className={styles.wrap}>
      <div className={styles.head}>
        <div>
          <h1 className={styles.title}>Site visit records</h1>
          <p className={styles.sub}>
            {readiness === 'visit-error' ? 'Visit records unavailable' : readiness === 'pipeline-error' ? 'Linked visit records unavailable' : !registerReady ? 'Loading visit records…' : `${filtered.length} ${showingCancelled ? 'cancelled visits' : 'visible records'}`}
          </p>
        </div>
        <div className={styles.bookingActions}>
          <SiteVisitRouteLink className={styles.addBtn} href="/dashboard/site-visits/new">
            <Plus size={16} aria-hidden="true" /> Log visit
          </SiteVisitRouteLink>
          {canBookCompany && <SiteVisitRouteLink className={styles.companyBookingBtn} href="/dashboard/site-visits/new?pool=company">
            <Building2 size={16} aria-hidden="true" /> Book for a Company Lead
          </SiteVisitRouteLink>}
        </div>
      </div>

      <div className={styles.desktopTools}>{tools}{spending}</div>
      {!fromPipeline && !showingCancelled && all.isSuccess && !all.isPaused && (
        <NextMobileVisit visits={countable} today={today} homeWindow={homeWindow} staffKey={isManager || demoMode ? null : profile?.key ?? ''} />
      )}
      <details className={styles.mobileTools}>
        <summary>Reports, duties &amp; visit tools</summary>
        {tools}{spending}{visitTotals}
      </details>

      <div className={styles.desktopTools}>{visitTotals}</div>

      {!fromPipeline && <section className={styles.queueSection} aria-label="Visit work queues">
        <div className={styles.queueHeading}>Work queues <span>{homeUpcoming ? "Upcoming: next 7 days" : "Across all dates"}</span></div>
        <div className={styles.queueGrid}>
          {([
            ['all', 'All visits', countable.length],
            ['upcoming', homeUpcoming ? 'Upcoming · 7 days' : 'Upcoming', queueCounts.upcoming],
            ['attendance', 'Confirm attendance', queueCounts.attendance],
            ['rescheduled', 'Rescheduled', queueCounts.rescheduled],
          ] as const).map(([key, label, count]) => (
            <button type="button" key={key} className={`${styles.queueButton} ${queueFilter === key ? styles.queueButtonActive : ''}`}
              aria-pressed={queueFilter === key} onClick={() => { setQueueFilter(key); if (showingCancelled) setOutcomeFilter('all'); }}>
              <span>{label}</span><strong>{all.isSuccess && (!homeUpcoming || key === 'upcoming') ? count : '—'}</strong>
            </button>
          ))}
        </div>
      </section>}

      {homeUpcoming && <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
        <span>{isManager ? "Company visits" : "Your own bookings"} for the same seven-day window as Home.</span>
        <button type="button" className="min-h-9 font-medium underline" onClick={() => navigate("/dashboard/site-visits")}>Open full register</button>
      </div>}

      {pipelineRange && <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
        <span role={readiness === 'pipeline-error' ? 'alert' : 'status'}>
          {readiness === 'pipeline-error' ? "Could not verify the linked Pipeline visits." : registerReady ? `${scopedVisits.length} linked attended ${scopedVisits.length === 1 ? "visit" : "visits"}` : "Checking linked Pipeline visits…"}
        </span>
        <span>
          <time dateTime={pipelineRange.from}>{formatVisitDate(pipelineRange.from)}</time>
          {pipelineRange.to !== pipelineRange.from && <> to <time dateTime={pipelineRange.to}>{formatVisitDate(pipelineRange.to)}</time></>}
          {pipelineStaff && ` · ${staff?.find((person) => person.key === pipelineStaff)?.name ?? "Selected staff member"}`}
        </span>
        {(pipelineRegister.isError || pipelineRegister.isPaused) && <button type="button" className="min-h-9 font-medium underline"
          disabled={pipelineRegister.isFetching && !pipelineRegister.isPaused} onClick={()=>void pipelineRegister.refetch()}>Retry linked visits</button>}
        <SiteVisitRouteLink className="min-h-11 content-center font-medium underline" href={pipelineVisitReturnHref(pipelineRange, pipelineStaff, pipelineCohort)}>Back to Pipeline</SiteVisitRouteLink>
        <SiteVisitRouteLink className="min-h-11 content-center font-medium underline" href="/dashboard/site-visits">Show all Site Visits</SiteVisitRouteLink>
      </div>}
      <div className={styles.filterRow}>
        <input className={styles.search} aria-label="Search visits" placeholder="Search client name or contact…" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <details className={styles.advancedFilters}>
        <summary>More filters {staffFilter || outcomeFilter !== 'all' || linkFilter !== 'all' || poolFilter !== 'all' || siteFilter ? '· active' : ''}</summary>
        <div className={styles.filterRow}>
        <select className={styles.staffSelect} aria-label="Filter by staff recorder" value={staffFilter} onChange={(e) => setStaffFilter(e.target.value)}>
          <option value="">All staff recorders</option>
          {(staff ?? []).filter((s) => s.role === 'agent').map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
        </select>
        {!fromPipeline && <>
        <select className={styles.staffSelect} aria-label="Filter visit outcome" value={outcomeFilter} onChange={(e) => {setOutcomeFilter(e.target.value); if (e.target.value === 'cancelled') setQueueFilter('all');}}>
          <option value="all">All outcomes</option><option value="attended">Attended</option><option value="no-show">Did not attend</option><option value="unconfirmed">Unconfirmed</option><option value="cancelled">Cancelled</option>
        </select>
        <select className={styles.staffSelect} aria-label="Filter lead link" value={linkFilter} onChange={(e) => setLinkFilter(e.target.value)}>
          <option value="all">All lead links</option><option value="linked">Linked lead</option><option value="unlinked">Unlinked visit</option>
        </select>
        </>}
        <select className={styles.staffSelect} aria-label="Filter visit ownership" value={poolFilter} onChange={(e) => setPoolFilter(e.target.value as VisitClientPool | 'all')}>
          <option value="all">All ownership groups</option>
          {(Object.keys(visitClientPoolLabels) as VisitClientPool[]).map((pool) => <option key={pool} value={pool}>{visitClientPoolLabels[pool]}</option>)}
        </select>
        <select className={styles.staffSelect} aria-label="Filter site" value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
          <option value="">All sites</option>{sites.map((site) => <option key={site} value={site}>{site}</option>)}
        </select>
        {(query || staffFilter || outcomeFilter !== 'all' || linkFilter !== 'all' || poolFilter !== 'all' || siteFilter || queueFilter !== 'all') && <button type="button" className={styles.clearBtn} onClick={() => { setQuery(''); setStaffFilter(''); setOutcomeFilter('all'); setLinkFilter('all'); setPoolFilter('all'); setSiteFilter(''); setQueueFilter('all'); }}>Clear filters</button>}
        </div>
      </details>

      {registerReady && !homeUpcoming && !fromPipeline && (queueFilter === 'all' ? <PeriodFilterBar state={period} resultCount={filtered.length} totalCount={byStaff.length} /> :
        <p className={styles.queueContext}>Showing {queueFilter === 'attendance' ? 'visits needing attendance confirmation' : queueFilter === 'upcoming' ? 'upcoming visits' : 'rescheduled visits'} across all dates. Choose All visits to return to period filtering.</p>)}

      {readiness === 'loading' && <p role="status" className={styles.emptyMsg}>Loading visit records…</p>}
      {readiness === 'visit-error' && <div role="alert" className={styles.emptyMsg}>Could not verify the visit register. <button type="button" className={styles.clearBtn} disabled={register.isFetching && !register.isPaused} onClick={() => void register.refetch()}>Retry</button></div>}
      {registerReady && filtered.slice(0, visibleLimit).map((v) => {
        const isOpen = expanded.has(v.id);
        const pool = visitClientPool(v.clientPool, v.leadId);
        const mayOpenRecord = isManager || demoMode || v.agentKey === profile?.key;
        const visibleLeadOwner = v.leadId ? leadOwners.data?.[v.leadId] : undefined;
        const leadRoute = v.leadId && (demoMode || visibleLeadOwner === profile?.key || visibleLeadOwner === 'company' || isManager)
          ? (demoMode ? `/dashboard/pipeline/${v.leadId}` : leadDestination(v.leadId, visibleLeadOwner))
          : null;
        const outcome = v.deletedAt ? 'cancelled' : v.attended === true ? 'attended' : v.attended === false ? 'no-show' : 'unconfirmed';
        const outcomeLabel = { cancelled: 'Cancelled', attended: 'Attended', 'no-show': 'Did not attend', unconfirmed: 'Unconfirmed' }[outcome];
        const detailId = `visit-register-details-${v.id}`;
        return (
          <div className={styles.card} key={v.id}>
            <button type="button" className={styles.row} onClick={() => toggle(v.id)} aria-expanded={isOpen} aria-controls={isOpen ? detailId : undefined}>
              <span className={styles.dateBlock}>
                <CalendarDays size={15} aria-hidden="true" className={styles.dateIcon} />
                <time className={styles.date} dateTime={v.visitDate}>{formatVisitDate(v.visitDate)}</time>
                {v.visitTime && <span className={styles.time}>{v.visitTime}</span>}
              </span>
              <span className={styles.rowMain}>
                <span className={styles.name}>{v.name}</span>
                <span className={styles.meta}>{visitClientPoolLabels[pool]}</span>
                {(v.site || v.plot) && <span className={styles.location}>{[visitDestinationLabel(v.site), v.plot].filter(Boolean).join(' · ')}</span>}
                {(v.contact || v.agentName) && <span className={styles.meta}>{[v.contact, v.agentName].filter(Boolean).join(' · ')}</span>}
              </span>
              <span className={styles.status} data-outcome={outcome}>{outcomeLabel}</span>
              <span aria-hidden="true" className={`${styles.chevron} ${isOpen ? styles.chevronOpen : ''}`}>
                <Icon name="chevronDown" size={15} />
              </span>
            </button>
            {isOpen && (
              <div className={styles.detail} id={detailId}>
                {v.deletedAt ? <p className={styles.detailValue}>This visit is cancelled and cannot be edited from the register.</p> : <>
                {mayOpenRecord && <SiteVisitRouteLink className={styles.pdfRowBtn} href={`/dashboard/site-visits/${encodeURIComponent(v.id)}`}>Open full visit record →</SiteVisitRouteLink>}
                <SiteVisitRouteLink className={styles.pdfRowBtn} href={`/dashboard/site-visit-authorization?date=${encodeURIComponent(v.visitDate)}`}>
                  View in Authorization on {v.visitDate} →
                </SiteVisitRouteLink>
                <button
                  type="button"
                  className={styles.pdfRowBtn}
                  disabled={downloadPdf.isPending}
                  onClick={(e) => {
                    e.stopPropagation();
                    setFormDownload({visitId:v.id,status:'preparing'});
                    downloadPdf.mutate(v, {
                      onSuccess: () => setFormDownload({visitId:v.id,status:'started'}),
                      onError: () => setFormDownload({visitId:v.id,status:'error'}),
                    });
                  }}
                >
                  {formDownload?.visitId===v.id && formDownload.status==='preparing' ? 'Preparing PDF…' : (<span className="inline-flex items-center gap-1"><Download className="size-4" aria-hidden="true" /> Download request form (PDF)</span>)}
                </button>
                {formDownload?.visitId === v.id && formDownload.status !== 'preparing' && <p role={formDownload.status==='error'?'alert':'status'} className={styles.detailValue}>{formDownload.status==='error'?'Could not generate the request PDF. Try again.':'PDF download started.'}</p>}
                {cancelVisit.isError && deletingId === v.id && <p role="alert" className={styles.detailValue}>Could not cancel the visit. Its status hasn’t been confirmed. Refresh before trying again.</p>}
                {leadRoute ? (
                  <button
                    type="button"
                    className={styles.pdfRowBtn}
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate(leadRoute);
                    }}
                  >
                    View {leadOwners.data?.[v.leadId ?? ''] === 'company' ? 'Company Lead' : 'pipeline lead'} →
                  </button>
                ) : v.leadId ? (
                  <p className={styles.detailValue}>{leadOwners.isLoading ? 'Checking linked lead…' : 'Linked lead unavailable to this account.'}</p>
                ) : (v.agentKey === profile?.key || isManager) ? (<>
                  {pool !== 'company' && <button
                    type="button"
                    className={styles.pdfRowBtn}
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate('/dashboard/pipeline/new', { state: { name: v.name, contact: v.contact, returnTo: '/dashboard/site-visits', siteVisitIdToLink: v.id, agentKeyOverride: v.agentKey, agentNameOverride: v.agentName } });
                    }}
                  >
                    {v.agentKey === profile?.key ? 'Add to my pipeline' : 'Add to recorder’s pipeline'}
                  </button>}
                  {pool !== 'personal' && canCreateCompanyLead && <button
                    type="button"
                    className={styles.pdfRowBtn}
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate('/dashboard/pipeline/new', { state: { name: v.name, contact: v.contact, returnTo: '/dashboard/site-visits', siteVisitIdToLink: v.id, agentKeyOverride: 'company' } });
                    }}
                  >
                    Add to Company Leads
                  </button>}
                </>) : <p className={styles.detailValue}>Only the booking staff member or Management can link this visit to a pipeline.</p>}
                {(isManager || v.agentKey === profile?.key) &&
                  (deletingId === v.id ? (
                    <div className={styles.deleteConfirm} onClick={(e) => e.stopPropagation()}>
                      <input
                        className={styles.search}
                        placeholder="Why is this visit being cancelled?"
                        value={deleteReason}
                        onChange={(e) => setDeleteReason(e.target.value)}
                      />
                      <div className={styles.deleteConfirmActions}>
                        <button
                          type="button"
                          className={styles.pdfRowBtnDanger}
                          disabled={!deleteReason.trim() || cancelVisit.isPending}
                          onClick={() =>
                            cancelVisit.mutateAsync({ id: v.id, reason: deleteReason.trim() }).then(() => {
                              setDeletingId(null);
                              setDeleteReason('');
                            }).catch(() => { void all.refetch(); })
                          }
                        >
                          {cancelVisit.isPending ? 'Cancelling…' : 'Confirm cancellation'}
                        </button>
                        <button
                          type="button"
                          className={styles.pdfRowBtn}
                          onClick={() => {
                            setDeletingId(null);
                            setDeleteReason('');
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className={styles.pdfRowBtnDanger}
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeletingId(v.id);
                      }}
                    >
                      Cancel this visit
                    </button>
                  ))}
                </>}
              </div>
            )}
          </div>
        );
      })}
      {registerReady && filtered.length > visibleLimit && <button type="button" className={styles.clearBtn}
        onClick={() => setRegisterWindow({key:viewKey,limit:visibleLimit+24})}>Show more visits ({Math.min(visibleLimit,filtered.length)} of {filtered.length})</button>}
      {registerReady && filtered.length === 0 && (
        <p className={styles.emptyMsg}>
          {fromPipeline && scopedVisits.length === 0 ? "No linked attended visits for this date range." : homeUpcoming && byStaff.length === 0 ? 'No upcoming visits in the next 7 days.' : byStaff.length === 0 ? (showingCancelled?'No cancelled visits in this register.':'No site visits logged yet.') : queueFilter !== 'all' ? 'No visits match this work queue and the selected filters.' : q ? `No visits match "${query}".` : `No visits match the selected filters for ${period.label}. Widen or clear the filters above.`}
        </p>
      )}
    </div>
  );
}

function NextMobileVisit({ visits, today, homeWindow, staffKey }: {
  visits: NonNullable<ReturnType<typeof useAllSiteVisits>['data']>;
  today: string;
  homeWindow: Parameters<typeof isUpcomingRegisterVisit>[2];
  staffKey: string | null;
}) {
  const now = useMobileVisitSlotClock();
  if (now === null) return null;
  let nextVisit: (typeof visits)[number] | undefined;
  let nextAt = Infinity;
  // Read only from the already authorized register. Leave the ordinary
  // queue, Home count and attendance filtering on their original day rules.
  for (const visit of visits) {
    if ((staffKey !== null && visit.agentKey !== staffKey) || !isUpcomingRegisterVisit(visit, today, homeWindow)) continue;
    const at = nextVisitSlotMs(visit.visitDate, visit.visitTime);
    if (!Number.isFinite(at) || at + 60_000 <= now) continue;
    if (at < nextAt || (at === nextAt && nextVisit && visit.id < nextVisit.id)) {
      nextVisit = visit;
      nextAt = at;
    }
  }
  if (!nextVisit) return null;
  const clock = visitSlotClock(nextVisit.visitTime);
  return (
    <section className={styles.nextMobile} aria-label="Next visit">
        <div><span className={styles.nextEyebrow}>Next visit</span><strong>{nextVisit.name}</strong><small>{formatVisitDate(nextVisit.visitDate)}{clock ? ` · ${clock} Ghana time` : ''}{nextVisit.site ? ` · ${visitDestinationLabel(nextVisit.site)}` : ''}</small></div>
        <SiteVisitRouteLink className={styles.nextOpen} href={`/dashboard/site-visits/${encodeURIComponent(nextVisit.id)}`}>Open visit <ArrowUpRight size={15} aria-hidden="true" /></SiteVisitRouteLink>
      </section>
  );
}
