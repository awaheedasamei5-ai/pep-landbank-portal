"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import { matchesPipelineBalance, pipelineBalanceFilter, pipelineRegisterSearch, pipelineRegisterSignal, pipelineStageFilter, type PipelineRegisterSignal } from '@/lib/palmstead/home-drilldown';
import { Outlet, useLocation, useNavigate, useSearchParams } from 'react-router';
import { Archive, Trash2, ArrowRight, BarChart3, Download, FileText, Pencil, Phone, Receipt, Upload } from 'lucide-react';
import { ghs } from '../../../shared/lib/format';
import { PipelineReportingPeriod } from '../components/PipelineReportingPeriod';
import { inRange, periodToRange } from '../../../shared/lib/engagementPeriod';
import { readPipelineReportingPeriod, writePipelineReportingPeriod } from '../lib/pipelineDashboardPeriod';
import { pipelineVisitsHref } from '../../../shared/lib/pipelineVisitsLink';
import { PipelineFinancialOverview } from '../components/PipelineFinancialOverview';
import { MobileStageSelect, RegisterActionBar } from '../components/MobileRegisterControls';
import controls from '../components/MobileRegisterControls.module.css';
import { PipelineRegisterSearch } from '../components/PipelineRegisterSearch';
import { PipelineEngagement, type EvidenceStatus } from '../components/PipelineEngagement';
import { usePipelineRegister, useScopedActivity, useScopedPayments, useScopedVisits } from '../../../shared/hooks/useScopedActivity';
import { useAssignLead, useUpdateLead, useDeleteLead, useDeleteFullPipeline } from '../hooks/useLead';
import { useStaffDirectory } from '../../memos/hooks/useMemos';
import { useSessionStore } from '../../../auth/useSessionStore';
import { getDataSource } from '../../../data/source';
import { useClientRegisterNavigation } from '../hooks/useClientRegisterNavigation';
import { LogCallDialog } from '../../company-leads/components/LogCallDialog';
import { LeadRegisterCard } from '../components/LeadRegisterCard';
import { StageBadge } from '../components/StageBadge';
import { StaffPipelineImportCard } from '../components/StaffPipelineImportCard';
import { PipelineImportCard } from '../../manager/components/PipelineImportCard';
import { useDownloadAgentPipeline, useDownloadMasterPipeline } from '../../manager/hooks/usePipelineExcel';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { useDownloadLeadQuotationPdf } from '../../quotation/hooks/useQuotationPdf';
import { friendlyError } from '../../../shared/lib/friendlyError';
import {
  EMPTY_FILTERS,
  STAGE_FUNNEL_LABELS,
  STAGE_FUNNEL_ORDER,
  computePipelineKpis,
  filterLeads,
  filterPipelineSignalLeads,
  type PipelineFilters,
} from '../lib/pipelineListLogic';
import { visibleBulkSelection } from '../lib/visibleBulkSelection';
import { qtyOfType } from '../lib/pipelineLogic';
import type { Lead } from '../../../types/domain';
import styles from './PipelineListScreen.module.css';

function exportLeadsCsv(leads: Lead[]) {
  const headers = ['Name', 'Contact', 'Plot type', 'No. plots', 'Stage', 'Priority', 'Grand total', 'Paid', 'Balance', 'Next action', 'Due date'];
  const rows = leads.map((l) => [
    l.name,
    l.contact,
    l.plotType,
    String(l.noPlots),
    STAGE_FUNNEL_LABELS[l.stage],
    l.priority || 'Low',
    String(l.grandTotal),
    String(l.amtPaid),
    String(Math.max(l.grandTotal - l.amtPaid, 0)),
    l.nextAction || '',
    l.nextActionDate || '',
  ]);
  const csv = [headers, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pipeline-export-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// Master Spec Section 4 in full: KPI strip (7 metrics), stage funnel using
// real vocabulary, 8-dimension filters (opens as a panel -- doubles for
// the mobile "bottom sheet" requirement and a desktop inline panel), a
// dense desktop table vs stacked mobile cards (CSS-toggled, not two
// separate data-fetch paths), safe-only bulk actions (export/assign/tag/
// archive -- bulk delete is deliberately not offered at all), and a real
// working Edit affordance + status badge on every row.
//
// Also serves as Master Pipeline (`/dashboard/pipeline`) -- per the user's
// explicit correction, there is no separate "Company Pipeline" concept;
// Master Pipeline is this exact same app, just scoped company-wide with
// a staff filter added, not a second bespoke screen (the old, much
// poorer ManagerPipelineScreen this replaced never got KPIs/filters/
// import/export at all).
//
// Real bug found live (2026-09-11, user report + screenshot): there is
// only ONE real route/sidebar entry for this screen (/dashboard/pipeline,
// labeled "Master Pipeline" in sidebar-items.ts) -- `isMaster` used to be
// derived from the URL path, which is unconditionally true for every
// viewer since there's no second path to ever be false against. Every
// plain agent has been seeing the "Master Pipeline" title, the manager-
// only staff filter dropdown, "Export/Import Master Pipeline", and the
// "View archived leads" link -- real RLS still correctly scoped the
// underlying leads query down to their own rows regardless (confirmed:
// listAll() enforces agent_key=my_key() OR manager server-side), so this
// was never a data leak, but it's real wrong UI/behavior: "the staff
// version of the pipeline is my pipeline and not master pipeline, master
// pipeline is only for management." Now role-derived instead.
export function PipelineListScreen() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const profile = useSessionStore((s) => s.profile);
  const isMaster = profile?.role === 'manager';
  const basePath = '/dashboard/pipeline';
  const view = searchParams.get('view');
  const signal = pipelineRegisterSignal(searchParams.get('signal'));
  const hasDrilldown = Boolean(signal || pipelineStageFilter(searchParams.get('stage'))
    || pipelineBalanceFilter(searchParams.get('balance')) || (isMaster && searchParams.get('agent')));
  const dashboardView = location.pathname === basePath && (view === 'dashboard' || (view !== 'register' && !hasDrilldown));
  function showPipelineView(view: 'dashboard' | 'register') {
    const next = new URLSearchParams(searchParams);
    next.set('view', view);
    if (view === 'dashboard') next.delete('signal');
    setSearchParams(next);
  }
  // Real fix, caught live: the detail route is now nested under this
  // one (see router.tsx's own comment) so the list stays mounted while
  // the drawer is open -- necessary for the desktop split view to have
  // an actual list behind it, not empty canvas. But on mobile the
  // detail screen is meant to fully REPLACE the list (a distinct
  // full-screen navigation), not stack below it -- this hides the
  // list's own content below 1024px whenever a lead's own nested route
  // is active, while it stays mounted (so scroll position/filters
  // aren't lost) and fully visible again once desktop's own CSS takes
  // over.
  const hasDetailOpen = new RegExp(`^${basePath}/[^/]+$`).test(location.pathname);
  const openClient = useClientRegisterNavigation(basePath, hasDetailOpen, pipelineRegisterSearch(searchParams, isMaster));
  const workspace = isMaster ? 'master' : 'staff';
  const register = usePipelineRegister(workspace);
  const { data: leads, isLoading } = register;
  const { data: staff } = useStaffDirectory();
  const assignLead = useAssignLead();
  const updateLead = useUpdateLead();
  const deleteLead = useDeleteLead();
  const deleteFullPipeline = useDeleteFullPipeline();
  const downloadAgentPipeline = useDownloadAgentPipeline();
  const downloadMasterPipeline = useDownloadMasterPipeline();
  const { data: config } = useConfig();
  const downloadLeadQuotation = useDownloadLeadQuotationPdf();
  const demoMode = useSessionStore((s) => s.demoMode);

  const [query, setQuery] = useState('');
  const reportPeriod = searchParams.get('report');
  const period = useMemo(() => readPipelineReportingPeriod(reportPeriod), [reportPeriod]);
  const leadCohort = searchParams.get('balanceScope') === 'added';
  const range = useMemo(() => periodToRange(period), [period]);
  const wantedStage = pipelineStageFilter(searchParams.get('stage'));
  const wantedStaff = isMaster ? searchParams.get('agent') ?? '' : '';
  const wantedBalance = pipelineBalanceFilter(searchParams.get('balance'));
  const [filters, setFilters] = useState<PipelineFilters>(() => ({ ...EMPTY_FILTERS, stage: wantedStage }));
  const [staffFilter, setStaffFilter] = useState(wantedStaff);
  const [balanceFilter, setBalanceFilter] = useState(wantedBalance);
  // This list remains mounted when the client drawer opens. Only new
  // drill-down parameters reset its filters; drawer navigation carries them.
  // An explicit bare register URL also clears the previous drill-down.
  const lastDrilldown = useRef({ stage: wantedStage, staff: wantedStaff, balance: wantedBalance, signal });
  useEffect(() => {
    if (hasDetailOpen) return;
    if (lastDrilldown.current.stage === wantedStage && lastDrilldown.current.staff === wantedStaff && lastDrilldown.current.balance === wantedBalance && lastDrilldown.current.signal === signal) return;
    if (lastDrilldown.current.staff !== wantedStaff) clearBulk();
    lastDrilldown.current = { stage: wantedStage, staff: wantedStaff, balance: wantedBalance, signal };
    setQuery('');
    setFilters({ ...EMPTY_FILTERS, stage: wantedStage });
    setStaffFilter(wantedStaff);
    setBalanceFilter(wantedBalance);
  }, [hasDetailOpen, signal, wantedStage, wantedStaff, wantedBalance]);
  function clearBalanceFilter() {
    setBalanceFilter('');
    const next = new URLSearchParams(searchParams);
    next.delete('balance');
    next.set('view', 'register');
    lastDrilldown.current = { stage: wantedStage, staff: wantedStaff, balance: '', signal };
    setSearchParams(next);
  }
  function changeStaffScope(key: string) {
    if (!isMaster || hasDetailOpen || bulkBusy || key === staffFilter) return;
    clearBulk();
    const next = new URLSearchParams(searchParams);
    next.set('view', dashboardView ? 'dashboard' : 'register');
    if (key) next.set('agent', key);
    else next.delete('agent');
    // A deliberate scope change should not discard the current search or filters.
    lastDrilldown.current = { stage: wantedStage, staff: key, balance: wantedBalance, signal };
    setStaffFilter(key);
    setSearchParams(next);
  }
  const staffOptions = (staff ?? []).filter(person => person.role === 'agent');
  const staffScopeLabel = staffFilter
    ? staffOptions.find(person => person.key === staffFilter)?.name ?? 'Selected staff member'
    : 'All staff and company leads';
  const [callLead, setCallLead] = useState<Lead | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showArchiveTools, setShowArchiveTools] = useState(false);
  function toggleArchiveTools() {
    if (hasDetailOpen) return;
    setShowArchiveTools(active => dashboardView || !active);
    if (dashboardView) showPipelineView('register');
  }
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkMode, setBulkMode] = useState<'assign' | 'tag' | 'archive' | null>(null);
  const [bulkValue, setBulkValue] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState('');

  const byAgent = useMemo(() => (leads ?? []).filter((l) => !isMaster || !staffFilter || l.agent === staffFilter), [leads, isMaster, staffFilter]);
  const all = byAgent;
  const periodLeads = useMemo(() => leadCohort ? all.filter(lead => inRange(lead.date, range)) : all, [all, leadCohort, range]);
  function signalHref(metric: PipelineRegisterSignal) {
    // Start from a clean register so unrelated filters cannot change the card's count.
    const next = writePipelineReportingPeriod(new URLSearchParams(), period, leadCohort);
    if (isMaster && staffFilter) next.set('agent', staffFilter);
    next.set('signal', metric);
    return basePath + pipelineRegisterSearch(next, isMaster);
  }
  const engagementLeads = dashboardView && leads ? all : undefined;
  const scopedActivity = useScopedActivity(engagementLeads, workspace);
  const visitsQuery = useScopedVisits(engagementLeads, workspace);
  const paymentsQuery = useScopedPayments(engagementLeads, workspace);
  const siteVisits = visitsQuery.data;
  function status(query: {isError:boolean;isPaused:boolean;isPending:boolean}): EvidenceStatus {
    return query.isError || query.isPaused ? 'unavailable' : query.isPending ? 'loading' : 'ready';
  }
  const engagementStates = {
    register: status(register),
    calls: status(scopedActivity),
    visits: status(visitsQuery),
    cash: !paymentsQuery.isPending && !paymentsQuery.cashVerified ? 'unavailable' as const : status(paymentsQuery),
  };
  function retryPipelineEngagement() {
    void register.refetch();
    if (!leads) return;
    void scopedActivity.refetch();
    void visitsQuery.refetch();
    void paymentsQuery.refetch();
  }
  const sources = useMemo(() => Array.from(new Set(all.map((l) => l.leadSource).filter(Boolean))) as string[], [all]);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (dashboardView || !leads || register.isError || register.isPaused) return [];
    const registerRows = signal ? filterPipelineSignalLeads(periodLeads, signal) : all;
    const searched = q ? registerRows.filter(l => l.name.toLowerCase().includes(q) || l.contact.includes(q)) : registerRows;
    return filterLeads(searched, filters).filter(lead => matchesPipelineBalance(balanceFilter, lead.grandTotal, lead.amtPaid));
  }, [all, balanceFilter, dashboardView, filters, leads, periodLeads, q, register.isError, register.isPaused, signal]);
  const selectedRows = useMemo(() => visibleBulkSelection(filtered, selected), [filtered, selected]);

  // Do not keep or resurrect off-screen selections after a search or filter changes.
  useEffect(() => {
    if (selectedRows.length === selected.size || bulkBusy) return;
    setSelected(new Set(selectedRows.map(lead => lead.id)));
    setBulkMode(null);
    setBulkValue('');
  }, [bulkBusy, selected, selectedRows]);

  const attendedInPeriod = siteVisits?.filter(visit => visit.attended === true && inRange(visit.visitDate, range)).length ?? null;
  const registerTotals = computePipelineKpis(all, 0);
  const kpis = leadCohort ? computePipelineKpis(periodLeads, 0) : registerTotals;
  const reportingDates = dashboardView ? [range.from, ...scopedActivity.data.map(entry => entry.createdAt),
    ...(siteVisits ?? []).map(visit => visit.visitDate), ...all.map(lead => lead.date)].filter((value):value is string=>typeof value==='string') : [];
  const visitsHref = pipelineVisitsHref(range, isMaster ? staffFilter : undefined, leadCohort);
  const activeFilterCount = Object.entries(filters).filter(([k, v]) => k === 'overdueOnly' ? v === true : v !== '').length;

  const registerFiltered = !dashboardView && Boolean(q || activeFilterCount || staffFilter || balanceFilter || signal);
  const shownCount = dashboardView ? all.length : filtered.length;
  const shownPaidCount = registerFiltered
    ? filtered.filter((lead) => matchesPipelineBalance('fully-paid', lead.grandTotal, lead.amtPaid)).length
    : registerTotals.fullyPaid;
  const registerSubtitle = isLoading ? 'Loading leads…'
    : register.isError || !leads ? 'Lead count unavailable'
    : `${shownCount} ${registerFiltered ? 'matching ' : ''}lead${shownCount === 1 ? '' : 's'}${isMaster && !registerFiltered && !staffFilter ? ' company-wide' : ''} · ${shownPaidCount} paid in full`;

  function toggleSelect(id: string) {
    if (bulkBusy || !filtered.some(lead => lead.id === id)) return;
    setBulkError('');
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function clearBulk() {
    setSelected(new Set());
    setBulkMode(null);
    setBulkValue('');
  }

  async function applyBulk(action: (lead: Lead) => Promise<unknown>) {
    if (bulkBusy || !selectedRows.length || selectedRows.length !== selected.size) return;
    const targets = selectedRows;
    setBulkError('');
    setBulkBusy(true);
    let failures = 0;
    try {
      for (const lead of targets) {
        try { await action(lead); } catch { failures++; }
      }
    } finally {
      setBulkBusy(false);
      clearBulk();
    }
    if (failures) setBulkError(`${failures} of ${targets.length} selected leads could not be updated. Check the register before retrying.`);
  }

  async function runBulkAssign() {
    const target = (staff ?? []).find(person => person.key === bulkValue);
    if (!target) return;
    await applyBulk(lead => assignLead.mutateAsync({ id: lead.id, agentKey: target.key }));
  }

  async function runBulkTag() {
    const tag = bulkValue.trim();
    if (!tag) return;
    await applyBulk(async lead => {
      const existing = (lead.tags || '').split(',').map(value => value.trim()).filter(Boolean);
      if (!existing.includes(tag)) await updateLead.mutateAsync({ id: lead.id, patch: { tags: [...existing, tag].join(', ') } });
    });
  }

  async function runBulkArchive() {
    const reason = bulkValue.trim();
    if (!reason) return;
    await applyBulk(lead => deleteLead.mutateAsync({ id: lead.id, reason }));
  }

  // Ported from V1's real deleteFullPipelineConfirm (index.html) -- same
  // single-confirm UX (no reason picker), same "tell Management after,
  // not before" SMS. Not available to the master/manager view, same as
  // V1's own PROFILE.role!=='manager' gate: this deletes the SIGNED-IN
  // staff member's own pipeline, which a manager doesn't have one of in
  // this sense. See useDeleteFullPipeline's own comment for why the
  // underlying delete is soft (archive_lead_and_vacate), not V1's hard
  // DELETE.
  async function confirmDeleteFullPipeline() {
    if (!profile?.active || isMaster || !leads || hasDetailOpen || bulkBusy || register.isError || register.isPaused || deleteFullPipeline.isPending) return;
    const mineCount = leads.length;
    if (mineCount === 0) {
      window.alert('Your pipeline is already empty');
      return;
    }
    const sure = window.confirm(
      `Delete all ${mineCount} leads from the active pipeline? They will leave the active register, and Management can restore them. Management will be notified by SMS after records are archived.`
    );
    if (!sure) return;
    let archived: number;
    try {
      archived = await deleteFullPipeline.mutateAsync({ agentKey: profile.key, reason: 'Staff archived their entire pipeline' });
    } catch {
      return; // The mutation error is displayed beside the action.
    }
    if (archived !== mineCount) window.alert(`Archived ${archived} of ${mineCount} leads. Check the register for remaining records.`);
    if (archived === 0) return;

    const ds = getDataSource(demoMode);
    const managers = await ds.staff.list().catch(() => []);
    const toManagers = managers.filter((m) => m.role === 'manager');
    const phones = new Set(toManagers.map((m) => m.phone).filter((p): p is string => !!p));
    if (config?.companyPhone) phones.add(config.companyPhone);
    const body = `${profile.name} archived ${archived} lead(s) from their Palmstead pipeline.`;
    for (const phone of phones) ds.sms.send(phone, body, 'pipeline_deleted', profile.key).catch(() => {});
  }

  // Real bug caught live by the user, twice now: a fixed-position drawer
  // (position:fixed, anchored to the viewport's own right edge) combined
  // with the list's width computed as calc(100% - <magic number>px) of a
  // DIFFERENT box (.content) are two independent coordinate systems that
  // only happen to agree at the one viewport width they were eyeballed
  // against -- at any other width (a wider monitor, a resized window) a
  // visible gap opens up between the list and the drawer. The actual fix,
  // not a wider magic number: make the list and the drawer real flex
  // siblings in one row (.pageRow/.pageRowSplit below) so the SAME layout
  // algorithm divides the space between them -- there is no other number
  // for a gap to come from. This is the one split-view pattern for the
  // whole app (see ClientDatabaseScreen's identical structure); fixing it
  // here and only here, applied everywhere this pattern is used, is the
  // actual ask -- not a one-off patch.
  const reportAction = "inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none";
  const registerReports = <>
          <button type="button" className={`${reportAction} border-blue-500/25 bg-blue-500/5 text-blue-700 dark:text-blue-300`} onClick={() => navigate('/dashboard/pipeline/calls')}>
            <Phone className="size-4" aria-hidden="true" /> Call Log
          </button>
          <button type="button" className={`${reportAction} border-teal-500/25 bg-teal-500/5 text-teal-700 dark:text-teal-300`} onClick={() => navigate('/dashboard/pipeline/analytics')}>
            <BarChart3 className="size-4" aria-hidden="true" /> Analytics
          </button>
          <button type="button" className={`${reportAction} border-violet-500/25 bg-violet-500/5 text-violet-700 dark:text-violet-300`} onClick={() => navigate('/dashboard/pipeline/reports')}>
            <FileText className="size-4" aria-hidden="true" /> Sales report
          </button>
  </>;

  const deletePipelineAction = (id?: string) => !dashboardView && !isMaster && profile?.active && (
    <button type="button" id={id} className="ml-auto inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full bg-red-700 px-3 text-xs font-semibold text-white hover:bg-red-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:opacity-50"
              title="Removes your leads from the active register. Management can restore them."
              disabled={hasDetailOpen || bulkBusy || deleteFullPipeline.isPending || register.isError || register.isPaused || !leads?.length}
              onClick={() => void confirmDeleteFullPipeline()}>
              <Trash2 className="size-4" aria-hidden="true"/>
              {deleteFullPipeline.isPending ? 'Archiving…' : 'Delete pipeline'}
            </button>
  );
  const pipelineTools = (
    <section aria-label="Client register tools" className={`mb-4 grid gap-2 rounded-xl border bg-card p-3 sm:p-4 ${controls.shell}`}>
        <RegisterActionBar add={<button type="button" className={styles.addBtn} onClick={() => navigate('/dashboard/pipeline/new', { state: { returnTo: basePath + '?view=register' } })}>+ Add lead</button>}>
          <button type="button" className={styles.addBtn} aria-expanded={showImport} aria-controls="pipeline-import-tools" onClick={() => setShowImport(value => !value)}>
            <Upload className="size-4" aria-hidden="true" /> Import workbook
          </button>
          <button type="button" className={styles.addBtn} disabled={!profile || (isMaster ? downloadMasterPipeline.isPending : downloadAgentPipeline.isPending)}
            onClick={() => (isMaster ? downloadMasterPipeline.mutate() : profile && downloadAgentPipeline.mutate({ agentKey: profile.key, agentName: profile.name }))}>
            <Download className="size-4" aria-hidden="true" /> Export workbook
          </button>
          <button type="button" className={styles.addBtn} disabled={hasDetailOpen} aria-expanded={!dashboardView && showArchiveTools}
            aria-controls="pipeline-archive-tools" onClick={toggleArchiveTools}>
            <Archive className="size-4" aria-hidden="true" /> Archive leads
          </button>
          <div className={controls.mobileOnly} role="group" aria-label="Pipeline reports">{registerReports}{deletePipelineAction()}</div>
        </RegisterActionBar>
        <div id="pipeline-import-tools" hidden={!showImport}>{showImport && (isMaster ? <PipelineImportCard /> : <StaffPipelineImportCard />)}</div>
        {deleteFullPipeline.isError && <p role="alert" className={styles.emptyMsg}>{friendlyError(deleteFullPipeline.error, 'Could not archive your leads. Check the register before retrying.')}</p>}
        {downloadAgentPipeline.isError && <p role="alert" className={styles.emptyMsg}>{friendlyError(downloadAgentPipeline.error, 'Could not build the export.')}</p>}
        {downloadMasterPipeline.isError && <p role="alert" className={styles.emptyMsg}>{friendlyError(downloadMasterPipeline.error, 'Could not build the export.')}</p>}
      </section>
  );

  return (
    <div className={`${styles.pageRow} ${hasDetailOpen ? styles.pageRowSplit : ''}`}>
    <div className={`${styles.wrap} ${hasDetailOpen ? `${styles.wrapHiddenMobile} ${styles.wrapWithDrawer}` : ''}`}>
      <div className={styles.head}>
        <div>
          <h1 className={styles.title}>{isMaster ? 'Master Pipeline' : 'My pipeline'}</h1>
          <p className={styles.sub}>{registerSubtitle}</p>
        </div>
      </div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <nav aria-label="Pipeline views" className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg border bg-muted/40 p-1">
        <button type="button" aria-pressed={dashboardView} disabled={hasDetailOpen} onClick={() => showPipelineView('dashboard')} className="min-h-11 rounded-md px-3 text-sm font-medium text-muted-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm">Pipeline dashboard</button>
        <button type="button" aria-pressed={!dashboardView} disabled={hasDetailOpen} onClick={() => showPipelineView('register')} className="min-h-11 rounded-md px-3 text-sm font-medium text-muted-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm">Client register</button>
      </nav>
      <div className={controls.desktopOnly}>{deletePipelineAction('deletePipelineBtn')}</div>
      {isMaster && <label className={`flex max-w-full flex-wrap items-center gap-2 text-sm font-medium ${controls.staffScope}`}>
        <span>Staff scope</span>
        <select className={`${styles.staffSelect} min-h-11 max-w-full`} value={staffFilter}
          onChange={(event) => changeStaffScope(event.target.value)} disabled={hasDetailOpen || bulkBusy}>
          <option value="">All staff and company leads</option>
          {staffFilter && !staffOptions.some(person => person.key === staffFilter) && <option value={staffFilter}>Selected staff member</option>}
          {staffOptions.map(person => <option key={person.key} value={person.key}>{person.name}</option>)}
        </select>
      </label>}
      </div>
      {dashboardView ? <section aria-label="Pipeline dashboard" className="space-y-5">
      <PipelineFinancialOverview kpis={leads && !register.isError && !register.isPaused ? kpis : null} siteVisits={attendedInPeriod}
        highPriorityHref={signalHref('high-priority')} allocationReadyHref={signalHref('allocation-ready')}
        loading={isLoading} scopeLabel={isMaster ? staffScopeLabel : undefined} cohort={leadCohort} visitsHref={visitsHref}
        periodControl={<PipelineReportingPeriod filter={period} onChange={next => setSearchParams(writePipelineReportingPeriod(searchParams, next, true), { replace: true })}
          dates={reportingDates} cohort={leadCohort} setCohort={active => setSearchParams(writePipelineReportingPeriod(searchParams, period, active), { replace: true })}/>} />
      <PipelineEngagement leadRows={all} activity={scopedActivity.data} visits={siteVisits ?? []}
        payments={paymentsQuery.data ?? []} states={engagementStates}
        scope={isMaster ? staffScopeLabel : undefined} onRetry={retryPipelineEngagement} filter={period} visitsHref={visitsHref}
        cashMismatch={paymentsQuery.isSuccess && !paymentsQuery.cashVerified}/>
      </section> : <section aria-label="Client register">
      {pipelineTools}
      <section id="pipeline-archive-tools" hidden={!showArchiveTools} className="mb-4 rounded-lg border bg-card p-4" aria-label="Archive tools">
        {showArchiveTools && <>
          <h2 className="text-sm font-semibold">Remove leads from the active register</h2>
          <p className="mt-1 text-sm text-muted-foreground">Select leads in the table to archive them. Archiving is not permanent deletion.</p>
      {profile?.role === 'manager' && (
        <button type="button" className={styles.archivedLink} onClick={() => navigate('/dashboard/pipeline/archived')}>
          View archived leads <ArrowRight className="inline size-4" aria-hidden="true" />
        </button>
      )}
        </>}
      </section>
      {signal && <div className="flex flex-wrap items-center gap-2 px-1 text-sm">
        <strong>{signal === 'high-priority' ? 'High priority leads' : 'Leads ready for allocation'}</strong>
        {leadCohort && <span className="text-muted-foreground">Added {range.from} to {range.to}</span>}
        <button type="button" className="min-h-11 px-2 text-primary dark:text-ring underline" onClick={() => {
          const next = new URLSearchParams(searchParams);
          next.delete('signal');
          lastDrilldown.current = { stage: wantedStage, staff: wantedStaff, balance: wantedBalance, signal: '' };
          setSearchParams(next);
        }}>Clear dashboard filter</button>
      </div>}
      {balanceFilter && <div className="flex flex-wrap items-center gap-2 px-1 text-sm">
        <strong>{balanceFilter === 'fully-paid' ? 'Fully paid clients' : 'Outstanding balance'}</strong>
        <button type="button" className="min-h-11 px-2 text-primary dark:text-ring underline" onClick={clearBalanceFilter}>Clear balance filter</button>
      </div>}
      <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 ${controls.searchRow}`}>
        <div className="min-w-0 flex-1 basis-64"><PipelineRegisterSearch value={query} onChange={setQuery}/></div>
        <div className={`flex min-w-0 flex-wrap gap-2 ${controls.desktopOnly}`} aria-label="Pipeline reports">{registerReports}        </div>
      </div>

      {/* Real fix, caught live by the user: "Filters" used to sit inside
          the same horizontally-scrolling stage-pill row, so it scrolled
          out of view (and out of reach) the moment the list panel
          narrowed for the drawer. Pulled out as its own always-visible
          sibling instead -- the stage pills scroll on their own, Filters
          never does. */}
      <div className={`${styles.stageTabsRow} ${controls.stageRow}`}>
      <MobileStageSelect stage={filters.stage} onStage={(stage) => setFilters((current) => ({ ...current, stage }))} />
      <div className={`${styles.stageTabs} ${controls.desktopOnly}`}>
        <button type="button" className={`${styles.stageTab} ${filters.stage === '' ? styles.stageTabOn : ''}`} onClick={() => setFilters((f) => ({ ...f, stage: '' }))}>
          All
        </button>
        {STAGE_FUNNEL_ORDER.map((s) => (
          <button
            type="button"
            key={s}
            className={`${styles.stageTab} ${filters.stage === s ? styles.stageTabOn : ''}`}
            onClick={() => setFilters((f) => ({ ...f, stage: f.stage === s ? '' : s }))}
          >
            {STAGE_FUNNEL_LABELS[s]}
          </button>
        ))}
      </div>
      <button type="button" className={styles.filterToggle} aria-expanded={showFilters} aria-controls="pipeline-register-filters" onClick={() => setShowFilters((v) => !v)}>
        Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
      </button>
      </div>

      {showFilters && (
        <div id="pipeline-register-filters" className={styles.filterPanel}>
          <div className={styles.filterGrid}>
            <label className={styles.filterField}>
              <span>Priority</span>
              <select value={filters.priority} onChange={(e) => setFilters((f) => ({ ...f, priority: e.target.value }))}>
                <option value="">Any</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
            </label>
            <label className={styles.filterField}>
              <span>Payment state</span>
              <select value={filters.paymentState} onChange={(e) => setFilters((f) => ({ ...f, paymentState: e.target.value as PipelineFilters['paymentState'] }))}>
                <option value="">Any</option>
                <option value="not_started">Not started</option>
                <option value="partial">Partial</option>
                <option value="fully_paid">Fully paid</option>
              </select>
            </label>
            <label className={styles.filterField}>
              <span>Site visit</span>
              <select value={filters.siteVisitState} onChange={(e) => setFilters((f) => ({ ...f, siteVisitState: e.target.value as PipelineFilters['siteVisitState'] }))}>
                <option value="">Any</option>
                <option value="visited">Visited</option>
                <option value="not_yet">Not yet</option>
              </select>
            </label>
            <label className={styles.filterField}>
              <span>Allocation</span>
              <select value={filters.allocationReady} onChange={(e) => setFilters((f) => ({ ...f, allocationReady: e.target.value as PipelineFilters['allocationReady'] }))}>
                <option value="">Any</option>
                <option value="ready">Ready</option>
                <option value="not_ready">Not ready</option>
              </select>
            </label>
            <label className={styles.filterField}>
              <span>Source</span>
              <select value={filters.source} onChange={(e) => setFilters((f) => ({ ...f, source: e.target.value }))}>
                <option value="">Any</option>
                {sources.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.filterField}>
              <span>Added from</span>
              <input type="date" value={filters.dateFrom} onChange={(e) => setFilters((f) => ({ ...f, dateFrom: e.target.value }))} />
            </label>
            <label className={styles.filterField}>
              <span>Added to</span>
              <input type="date" value={filters.dateTo} onChange={(e) => setFilters((f) => ({ ...f, dateTo: e.target.value }))} />
            </label>
            <label className={styles.filterCheck}>
              <input type="checkbox" checked={filters.overdueOnly} onChange={(e) => setFilters((f) => ({ ...f, overdueOnly: e.target.checked }))} />
              Follow-ups overdue
            </label>
          </div>
          {activeFilterCount > 0 && (
            <button type="button" className={styles.clearFiltersBtn} onClick={() => setFilters(EMPTY_FILTERS)}>
              Clear filters
            </button>
          )}
        </div>
      )}

      {bulkError && <p role="alert" className={styles.emptyMsg}>{bulkError}</p>}
      {selectedRows.length > 0 && (
        <div className={styles.bulkBar}>
          {!bulkMode ? (
            <>
              <span className={styles.bulkCount}>{selectedRows.length} selected</span>
              <div className={styles.bulkActions}>
                <button type="button" className={styles.bulkBtn} disabled={bulkBusy || selectedRows.length !== selected.size} onClick={() => exportLeadsCsv(selectedRows)}>
                  Export selected CSV
                </button>
                <button type="button" className={styles.bulkBtn} onClick={() => setBulkMode('assign')}>
                  Assign
                </button>
                <button type="button" className={styles.bulkBtn} onClick={() => setBulkMode('tag')}>
                  Tag
                </button>
                <button type="button" className={styles.bulkBtnDanger} onClick={() => setBulkMode('archive')}>
                  Archive
                </button>
                <button type="button" className={styles.bulkCancel} onClick={clearBulk}>
                  Cancel
                </button>
              </div>
            </>
          ) : (
            <>
              {bulkMode === 'assign' && (
                <select className={styles.bulkInput} value={bulkValue} onChange={(e) => setBulkValue(e.target.value)}>
                  <option value="">Reassign {selectedRows.length} lead(s) to…</option>
                  {(staff ?? []).filter((s) => s.key !== profile?.key).map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
              {bulkMode === 'tag' && (
                <input className={styles.bulkInput} placeholder="Tag to add, e.g. VIP" value={bulkValue} onChange={(e) => setBulkValue(e.target.value)} />
              )}
              {bulkMode === 'archive' && (
                <input className={styles.bulkInput} placeholder="Reason for archiving (required)" value={bulkValue} onChange={(e) => setBulkValue(e.target.value)} />
              )}
              <div className={styles.bulkActions}>
                <button
                  type="button"
                  className={bulkMode === 'archive' ? styles.bulkBtnDanger : styles.bulkBtn}
                  disabled={bulkBusy || selectedRows.length !== selected.size || !bulkValue.trim()}
                  onClick={bulkMode === 'assign' ? runBulkAssign : bulkMode === 'tag' ? runBulkTag : runBulkArchive}
                >
                  {bulkBusy ? 'Working…' : 'Confirm'}
                </button>
                <button type="button" className={styles.bulkCancel} onClick={() => setBulkMode(null)}>
                  Back
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {isLoading && <p className={styles.emptyMsg}>Loading…</p>}
      {leads && !isLoading && filtered.length === 0 && <p className={styles.emptyMsg}>{all.length === 0 ? 'No leads yet — add your first one.' : 'No leads match these filters.'}</p>}

      {/* Desktop: dense table (Section 4.1). Mobile: stacked cards (4.2).
          Both render off the same `filtered` array -- CSS toggles which
          one is visible per breakpoint, so there's exactly one source of
          truth for what's on screen. */}
      {filtered.length > 0 && (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th className={styles.th} />
                <th className={styles.th}>Client</th>
                <th className={styles.th}>Contact</th>
                <th className={styles.th}>Plot</th>
                <th className={styles.th}>Grand total</th>
                <th className={styles.th}>Paid</th>
                <th className={styles.th}>Balance</th>
                <th className={styles.th}>Stage</th>
                <th className={styles.th}>Priority</th>
                <th className={styles.th} />
              </tr>
            </thead>
            <tbody>
              {filtered.map((l) => {
                return (
                  <tr key={l.id} className={styles.tr}>
                    <td className={styles.td}>
                      <input type="checkbox" checked={selected.has(l.id)} onChange={() => toggleSelect(l.id)} />
                    </td>
                    <td className={`${styles.td} ${styles.tdName}`}>
                      <button type="button" className={styles.clientOpen} data-client-entry="true" onClick={(event) => openClient(l.id, event.currentTarget)}>{l.name}</button>
                    </td>
                    <td className={styles.td}>{l.contact}</td>
                    <td className={styles.td}>
                      {l.plotType}
                      {qtyOfType(l.plotType, l.noPlots) > 1 ? ` ×${qtyOfType(l.plotType, l.noPlots)}` : ''}
                    </td>
                    <td className={`${styles.td} ${styles.tdMono}`}>{ghs(l.grandTotal)}</td>
                    <td className={`${styles.td} ${styles.tdMono}`}>{ghs(l.amtPaid)}</td>
                    <td className={`${styles.td} ${styles.tdMono}`}>{ghs(Math.max(l.grandTotal - l.amtPaid, 0))}</td>
                    <td className={styles.td}>
                      <StageBadge stage={l.stage} />
                    </td>
                    <td className={styles.td}>{l.priority || 'Low'}</td>
                    <td className={styles.td}>
                      <div className={styles.rowActions}>
                        <button
                          type="button"
                          className={styles.editIconBtn}
                          title="Download quotation"
                          aria-label={`Download quotation for ${l.name}`}
                          disabled={!config || downloadLeadQuotation.isPending}
                          onClick={() => config && downloadLeadQuotation.mutate({ lead: l, config })}
                        >
                          <span aria-hidden="true" className="grid size-4 place-items-center rounded-[3px] border border-current text-[11px] leading-none font-semibold">₵</span>
                        </button>
                        <button type="button" className={styles.editIconBtn} title="Edit" aria-label={`Edit ${l.name}`} data-client-entry="true" onClick={(event) => openClient(l.id, event.currentTarget)}>
                          <Pencil className="size-4" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className={styles.cardList}>
        {filtered.map((lead) => (
          <LeadRegisterCard
            key={lead.id}
            lead={lead}
            variant="pipeline"
            onOpen={(event) => openClient(lead.id, event.currentTarget)}
            selection={{ checked: selected.has(lead.id), onChange: () => toggleSelect(lead.id) }}
            actions={[
              ...(profile?.active && (isMaster || lead.agent === profile.key) ? [{
                label: 'Log a call', accessibleLabel: `Log a call with ${lead.name}`, icon: Phone, onClick: () => setCallLead(lead),
              }] : []),
              {
                label: 'Quotation', accessibleLabel: `Download quotation for ${lead.name}`, icon: Receipt, glyph: "₵",
                disabled: !config || downloadLeadQuotation.isPending,
                onClick: () => { if (config) downloadLeadQuotation.mutate({ lead, config }); },
              },
              { label: 'Edit', accessibleLabel: `Edit ${lead.name}`, icon: Pencil, opensClient: true, onClick: (event) => openClient(lead.id, event.currentTarget) },
            ]}
          />
        ))}
      </div>

      </section>}
    </div>
    {/* Nested route for a lead's own detail drawer -- see router.tsx's
        own comment. Sibling of .wrap (not inside it) so it renders
        regardless of hasDetailOpen's mobile-hide toggle above.
        PipelineDetailScreen positions itself as a fixed panel (desktop)
        or a plain full-page screen (mobile, via display:contents on its
        own wrappers). */}
    {callLead && <LogCallDialog lead={callLead} open onOpenChange={(open) => { if (!open) setCallLead(null); }} />}
    <Outlet />
    </div>
  );
}
