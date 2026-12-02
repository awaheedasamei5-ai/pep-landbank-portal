"use client";

import { useId, useMemo, useState } from 'react';
import { Outlet, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, BadgeCheck, BarChart3, ChevronDown, Clock3, Download, FileText, ListFilter, Pencil, Phone, Plus, Receipt, Search, Trash2, Upload, UsersRound, Wallet, WalletCards } from 'lucide-react';
import { ghs } from '../../../shared/lib/format';
import { PipePill, PipePillStrip } from '../../../shared/ui/PipePill';
import { EngagementDashboardPanel } from '../../../shared/ui/EngagementDashboardPanel';
import { useScopedActivity } from '../../../shared/hooks/useScopedActivity';
import { useLeads } from '../hooks/useLeads';
import { useAllLeads } from '../../payments/hooks/useLogPayment';
import { useAssignLead, useUpdateLead, useDeleteLead, useDeleteFullPipeline } from '../hooks/useLead';
import { useSiteVisits } from '../../site-visits/hooks/useSiteVisits';
import { useStaffDirectory } from '../../memos/hooks/useMemos';
import { useSessionStore } from '../../../auth/useSessionStore';
import { getDataSource } from '../../../data/source';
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
  isLeadOverdue,
  type PipelineFilters,
} from '../lib/pipelineListLogic';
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
  const [searchParams] = useSearchParams();
  const profile = useSessionStore((s) => s.profile);
  const isMaster = profile?.role === 'manager';
  const useLiventoMyDesktop = profile?.active === true && profile.role === 'agent';
  const basePath = '/dashboard/pipeline';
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
  // Both hooks are always called (React hooks rules), the unused one's
  // result is just discarded -- same pattern as useClients()' own
  // manager-vs-agent branch.
  const mine = useLeads();
  const master = useAllLeads();
  const { data: leads, isLoading, isError: leadsUnavailable } = isMaster ? master : mine;
  const { data: siteVisits } = useSiteVisits();
  const { data: staff, isSuccess: rosterReady } = useStaffDirectory();
  // A corresponding active manager in the existing roster opts into the
  // desktop presentation only. This is not an authorization check and
  // does not control or add any read, export or action.
  const useLiventoMasterDesktop = isMaster && profile?.active === true && rosterReady &&
    staff.some((person) => person.key === profile.key && person.role === 'manager' && person.active === true);
  const useLiventoDesktop = useLiventoMyDesktop || useLiventoMasterDesktop;
  const scopedActivity = useScopedActivity(leads ?? []);
  const demoModeForDashboard = useSessionStore((s) => s.demoMode);
  const paymentsQuery = useQuery({ queryKey: ['pipelinePayments'], queryFn: () => getDataSource(demoModeForDashboard).payments.listAll() });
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
  // Seeded once from Manager Home's own drill-down links
  // (?stage=/&agent=, the only two entry points that ever set these) --
  // local state afterward, matching every other filter on this screen,
  // not continuously URL-synced.
  const [filters, setFilters] = useState<PipelineFilters>(() => ({ ...EMPTY_FILTERS, stage: (searchParams.get('stage') as PipelineFilters['stage']) ?? '' }));
  const [staffFilter, setStaffFilter] = useState(() => searchParams.get('agent') ?? '');
  const [showFilters, setShowFilters] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [engagementOpen, setEngagementOpen] = useState(false);
  const engagementId = useId();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkMode, setBulkMode] = useState<'assign' | 'tag' | 'archive' | null>(null);
  const [bulkValue, setBulkValue] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);

  const byAgent = useMemo(() => (leads ?? []).filter((l) => !isMaster || !staffFilter || l.agent === staffFilter), [leads, isMaster, staffFilter]);
  const all = byAgent;
  const sources = useMemo(() => Array.from(new Set(all.map((l) => l.leadSource).filter(Boolean))) as string[], [all]);

  const q = query.trim().toLowerCase();
  const searched = q ? all.filter((l) => l.name.toLowerCase().includes(q) || l.contact.includes(q)) : all;
  const filtered = filterLeads(searched, filters);

  const kpis = computePipelineKpis(all, siteVisits?.length ?? 0);
  const paidCount = all.filter((l) => l.stage === '4').length;
  const activeFilterCount = Object.entries(filters).filter(([k, v]) => (k === 'overdueOnly' ? v === true : v !== '')).length;

  function toggleSelect(id: string) {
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

  async function runBulkAssign() {
    if (!bulkValue) return;
    const target = (staff ?? []).find((s) => s.key === bulkValue);
    if (!target) return;
    setBulkBusy(true);
    for (const id of selected) {
      await assignLead.mutateAsync({ id, agentKey: target.key }).catch(() => {});
    }
    setBulkBusy(false);
    clearBulk();
  }

  async function runBulkTag() {
    const tag = bulkValue.trim();
    if (!tag) return;
    setBulkBusy(true);
    for (const id of selected) {
      const lead = all.find((l) => l.id === id);
      if (!lead) continue;
      const existingTags = (lead.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
      if (existingTags.includes(tag)) continue;
      await updateLead.mutateAsync({ id, patch: { tags: [...existingTags, tag].join(', ') } }).catch(() => {});
    }
    setBulkBusy(false);
    clearBulk();
  }

  async function runBulkArchive() {
    const reason = bulkValue.trim();
    if (!reason) return;
    setBulkBusy(true);
    for (const id of selected) {
      await deleteLead.mutateAsync({ id, reason }).catch(() => {});
    }
    setBulkBusy(false);
    clearBulk();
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
    if (!profile || isMaster) return;
    const mineCount = (mine.data ?? []).length;
    if (mineCount === 0) {
      window.alert('Your pipeline is already empty');
      return;
    }
    const sure = window.confirm(
      `Delete your ENTIRE pipeline? This permanently removes all ${mineCount} of your leads and their records — this can't be undone. Management will be notified by SMS.`
    );
    if (!sure) return;
    const archived = await deleteFullPipeline.mutateAsync({ agentKey: profile.key, reason: 'Staff deleted their entire pipeline' });

    const ds = getDataSource(demoMode);
    const managers = await ds.staff.list().catch(() => []);
    const toManagers = managers.filter((m) => m.role === 'manager');
    const phones = new Set(toManagers.map((m) => m.phone).filter((p): p is string => !!p));
    if (config?.companyPhone) phones.add(config.companyPhone);
    const body = `${profile.name} just deleted their entire pipeline on Palmstead — ${archived} lead(s) permanently removed.`;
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
  return (
    <div className={`${styles.pageRow} ${hasDetailOpen ? styles.pageRowSplit : ''}`}>
    <div className={`${styles.wrap} ${useLiventoDesktop ? styles.liventoDesktop : ''} ${useLiventoMasterDesktop ? styles.liventoMasterDesktop : ''} ${hasDetailOpen ? `${styles.wrapHiddenMobile} ${styles.wrapWithDrawer}` : ''}`}>
      <div className={styles.head}>
        <div>
          <h1 className={styles.title}>{isMaster ? 'Master Pipeline' : 'My pipeline'}</h1>
          <p className={styles.sub}>
            {all.length} lead{all.length === 1 ? '' : 's'}
            {isMaster && (useLiventoMasterDesktop ? (
              <>
                <span className={styles.masterLegacyScope}> company-wide</span>
                {staffFilter && <span className={styles.masterDesktopOnly}> for selected staff</span>}
              </>
            ) : ' company-wide')} · {paidCount} paid in full
          </p>
        </div>
        <div className={styles.headActions}>
          {/* Real gap the user caught live: this screen used to only offer
              a plain CSV export, with no counterpart to Master Pipeline's
              full canonical-workbook export+import round trip on Reports.
              Same buildCanonicalPipelineWorkbook this agent's own data
              already flows through there (via useDownloadAgentPipeline,
              called here with the signed-in agent's own key/name) --
              matching column set, Lead ID and all, so a file round-tripped
              here can also be read back in by the Import panel below.
              Master mode swaps in the company-wide counterparts of both
              (useDownloadMasterPipeline / PipelineImportCard) -- the same
              two components Reports already used, not new ones. */}
          <div className={styles.liventoActionGroup}>
            <button type="button" className={styles.addBtn} onClick={() => navigate('/dashboard/pipeline/calls')}>
              <Phone className="size-4" aria-hidden="true" /> Call Log
            </button>
            <button type="button" className={styles.addBtn} onClick={() => navigate('/dashboard/pipeline/analytics')}>
              <BarChart3 className="size-4" aria-hidden="true" /> Analytics
            </button>
            <button type="button" className={styles.addBtn} onClick={() => navigate('/dashboard/pipeline/reports')}>
              <FileText className="size-4" aria-hidden="true" /> Sales report
            </button>
          </div>
          <div className={styles.liventoActionGroup}>
            <button
              type="button"
              className={styles.iconBtn}
              title={isMaster ? 'Export Master Pipeline (.xlsx)' : 'Export my pipeline (.xlsx)'}
              aria-label={useLiventoMasterDesktop ? 'Export Master Pipeline (.xlsx)' : undefined}
              disabled={isMaster ? downloadMasterPipeline.isPending : downloadAgentPipeline.isPending}
              onClick={() => (isMaster ? downloadMasterPipeline.mutate() : profile && downloadAgentPipeline.mutate({ agentKey: profile.key, agentName: profile.name }))}
            >
              <Download className="size-4" aria-hidden="true" />
              {useLiventoDesktop && <span className={styles.liventoActionText}>Export</span>}
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              title={isMaster ? 'Import Master Pipeline (.xlsx)' : 'Import my pipeline (.xlsx)'}
              aria-label={useLiventoMasterDesktop ? 'Import Master Pipeline (.xlsx)' : undefined}
              onClick={() => setShowImport((v) => !v)}
            >
              <Upload className="size-4" aria-hidden="true" />
              {useLiventoDesktop && <span className={styles.liventoActionText}>Import</span>}
            </button>
          </div>
          <button type="button" className={`${styles.addBtn} ${styles.liventoPrimary}`} onClick={() => navigate('/dashboard/pipeline/new', { state: { returnTo: basePath } })}>
            {useLiventoDesktop ? (
              <>
                <Plus className={styles.liventoActionGlyph} size={16} aria-hidden="true" />
                <span className={styles.liventoActionText}>Add lead</span>
                <span className={styles.liventoPlusText}>+ Add lead</span>
              </>
            ) : '+ Add lead'}
          </button>
          {!isMaster && (
            <button
              type="button"
              id="deletePipelineBtn"
              className={styles.bulkBtnDanger}
              disabled={deleteFullPipeline.isPending}
              title="Permanently delete your entire pipeline"
              onClick={confirmDeleteFullPipeline}
            >
              {useLiventoDesktop && <Trash2 className={styles.liventoActionGlyph} size={14} aria-hidden="true" />}
              {deleteFullPipeline.isPending ? 'Deleting…' : 'Delete pipeline'}
            </button>
          )}
        </div>
      </div>

      {downloadAgentPipeline.isError && <p className={styles.emptyMsg}>{friendlyError(downloadAgentPipeline.error, 'Could not build the export.')}</p>}
      {downloadMasterPipeline.isError && <p className={styles.emptyMsg}>{friendlyError(downloadMasterPipeline.error, 'Could not build the export.')}</p>}

      {showImport && (isMaster ? <PipelineImportCard /> : <StaffPipelineImportCard />)}

      {useLiventoDesktop && (
        <section className={styles.liventoSummary} aria-label={isMaster ? "Master Pipeline summary" : "My pipeline summary"}>
          {isLoading || leadsUnavailable || !leads ? (
            <p role="status" className={styles.liventoStatus}>
              {isLoading ? 'Loading pipeline summary…' : 'Pipeline summary unavailable'}
            </p>
          ) : (
            <>
              <dl className={styles.liventoMoney}>
                <div className={styles.liventoValue}><dt><span className={styles.liventoMetricIcon}><WalletCards size={15} strokeWidth={1.75} aria-hidden="true" /></span>Pipeline value</dt><dd>{ghs(kpis.pipelineValue)}</dd></div>
                <div className={styles.liventoCollected}><dt><span className={styles.liventoMetricIcon}><Wallet size={15} strokeWidth={1.75} aria-hidden="true" /></span>Collected</dt><dd>{ghs(kpis.collected)}</dd></div>
                <div className={styles.liventoOutstanding}><dt><span className={styles.liventoMetricIcon}><Clock3 size={15} strokeWidth={1.75} aria-hidden="true" /></span>Outstanding</dt><dd>{ghs(kpis.outstanding)}</dd></div>
                <div className={styles.liventoFullyPaid}><dt><span className={styles.liventoMetricIcon}><BadgeCheck size={15} strokeWidth={1.75} aria-hidden="true" /></span>Fully paid</dt><dd>{kpis.fullyPaid}</dd></div>
              </dl>
              <dl className={styles.liventoSupporting}>
                <div><dt>Site visits</dt><dd>{useLiventoMasterDesktop && !siteVisits ? '—' : kpis.siteVisits}</dd></div>
                <div><dt>High priority</dt><dd>{kpis.highPriority}</dd></div>
                <div><dt>Allocation ready</dt><dd>{kpis.allocationReady}</dd></div>
              </dl>
              {useLiventoMasterDesktop && <p className={styles.masterScopeNote}>Lead totals follow the staff filter. Site visits count visits on your account.</p>}
            </>
          )}
        </section>
      )}
      {useLiventoDesktop && (
        <div className={styles.liventoRegisterHeader}>
          <h2>Client register</h2>
          <button
            type="button"
            className={styles.liventoInsightsToggle}
            aria-expanded={engagementOpen}
            aria-controls={engagementId}
            onClick={() => setEngagementOpen((open) => !open)}
          >
            <BarChart3 size={15} strokeWidth={1.75} aria-hidden="true" />
            Engagement dashboard
            <ChevronDown className={styles.liventoInsightChevron} size={15} aria-hidden="true" />
          </button>
        </div>
      )}
      <div id={engagementId} className={styles.liventoEngagement} data-expanded={engagementOpen}>
        {useLiventoMasterDesktop && engagementOpen && (
          <p className={styles.masterScopeNote}>Call activity covers the leads you can view. Visit figures use visits on your account.</p>
        )}
        <EngagementDashboardPanel
          leads={all}
          activity={scopedActivity.data}
          visits={siteVisits ?? []}
          payments={paymentsQuery.data ?? []}
          isLoading={isLoading || scopedActivity.isLoading || paymentsQuery.isLoading}
          heading={isMaster ? 'Engagement dashboard — company-wide' : 'Engagement dashboard'}
        />
      </div>

      <div className={styles.searchRow}>
        {useLiventoDesktop && <Search className={styles.liventoSearchGlyph} size={16} strokeWidth={1.75} aria-hidden="true" />}
        <input className={styles.search} aria-label={useLiventoDesktop ? "Search clients by name or contact" : undefined} placeholder="Search by name or contact…" value={query} onChange={(e) => setQuery(e.target.value)} />
        {isMaster && (
          <div className={styles.masterStaffFilter}>
            {useLiventoMasterDesktop && <UsersRound className={styles.masterStaffIcon} size={16} strokeWidth={1.75} aria-hidden="true" />}
            <select
              className={styles.staffSelect}
              aria-label={useLiventoMasterDesktop ? "Filter Master Pipeline by staff" : undefined}
              value={staffFilter}
              onChange={(e) => setStaffFilter(e.target.value)}
            >
              <option value="">All staff</option>
              {(staff ?? []).filter((s) => s.role === 'agent').map((s) => (
                <option key={s.key} value={s.key}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className={styles.kpiWrap}>
        <PipePillStrip variant="register">
          <PipePill tone="blue" value={ghs(kpis.pipelineValue)} label="Pipeline value" isMoney />
          <PipePill tone="green" value={ghs(kpis.collected)} label="Collected" isMoney />
          <PipePill tone="orange" value={ghs(kpis.outstanding)} label="Outstanding" isMoney />
          <PipePill tone="gold" value={kpis.fullyPaid} label="Fully paid" />
          <PipePill tone="blue" value={kpis.siteVisits} label="Site visits" />
          <PipePill tone="red" value={kpis.highPriority} label="High priority" />
          <PipePill tone="green" value={kpis.allocationReady} label="Allocation ready" />
        </PipePillStrip>
      </div>

      {/* Real fix, caught live by the user: "Filters" used to sit inside
          the same horizontally-scrolling stage-pill row, so it scrolled
          out of view (and out of reach) the moment the list panel
          narrowed for the drawer. Pulled out as its own always-visible
          sibling instead -- the stage pills scroll on their own, Filters
          never does. */}
      <div className={styles.stageTabsRow}>
      <div className={styles.stageTabs}>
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
      <button type="button" className={styles.filterToggle} aria-expanded={useLiventoDesktop ? showFilters : undefined} onClick={() => setShowFilters((v) => !v)}>
        {useLiventoDesktop && <ListFilter className={styles.liventoActionGlyph} size={15} aria-hidden="true" />}
        Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
      </button>
      </div>

      {showFilters && (
        <div className={styles.filterPanel}>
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
              Overdue next action only
            </label>
          </div>
          {activeFilterCount > 0 && (
            <button type="button" className={styles.clearFiltersBtn} onClick={() => setFilters(EMPTY_FILTERS)}>
              Clear filters
            </button>
          )}
        </div>
      )}

      {selected.size > 0 && (
        <div className={styles.bulkBar}>
          {!bulkMode ? (
            <>
              <span className={styles.bulkCount}>{selected.size} selected</span>
              <div className={styles.bulkActions}>
                <button type="button" className={styles.bulkBtn} onClick={() => exportLeadsCsv(all.filter((l) => selected.has(l.id)))}>
                  Export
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
                  <option value="">Reassign {selected.size} lead(s) to…</option>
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
                  disabled={bulkBusy || !bulkValue.trim()}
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
      {!isLoading && filtered.length === 0 && <p className={styles.emptyMsg}>{all.length === 0 ? 'No leads yet — add your first one.' : 'No leads match these filters.'}</p>}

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
                <th className={`${styles.th} ${styles.liventoContactColumn}`}>Contact</th>
                <th className={styles.th}>Plot</th>
                <th className={styles.th}>Grand total</th>
                <th className={styles.th}>Paid</th>
                <th className={styles.th}>Balance</th>
                <th className={styles.th}>Next action</th>
                <th className={styles.th}>Stage</th>
                <th className={styles.th}>Priority</th>
                <th className={styles.th} />
              </tr>
            </thead>
            <tbody>
              {filtered.map((l) => {
                const overdue = isLeadOverdue(l);
                return (
                  <tr key={l.id} className={styles.tr}>
                    <td className={styles.td}>
                      <input type="checkbox" checked={selected.has(l.id)} onChange={() => toggleSelect(l.id)} />
                    </td>
                    <td className={`${styles.td} ${styles.tdName}`} onClick={() => navigate(`${basePath}/${l.id}`)}>
                      {useLiventoDesktop && (
                        <div className={styles.liventoContactIdentity}>
                          <button
                            type="button"
                            aria-describedby={l.contact ? `register-contact-${l.id}` : undefined}
                            onClick={(event) => { event.stopPropagation(); navigate(`${basePath}/${l.id}`); }}
                          >
                            {l.name}
                          </button>
                          {l.contact && <span id={`register-contact-${l.id}`}>{l.contact}</span>}
                        </div>
                      )}
                      {useLiventoDesktop ? <span className={styles.liventoLegacyName}>{l.name}</span> : l.name}
                    </td>
                    <td className={`${styles.td} ${styles.liventoContactColumn}`}>{l.contact}</td>
                    <td className={styles.td}>
                      {l.plotType}
                      {qtyOfType(l.plotType, l.noPlots) > 1 ? ` ×${qtyOfType(l.plotType, l.noPlots)}` : ''}
                    </td>
                    <td className={`${styles.td} ${styles.tdMono}`}>{ghs(l.grandTotal)}</td>
                    <td className={`${styles.td} ${styles.tdMono}`}>{ghs(l.amtPaid)}</td>
                    <td className={`${styles.td} ${styles.tdMono}`}>{ghs(Math.max(l.grandTotal - l.amtPaid, 0))}</td>
                    <td className={`${styles.td} ${overdue ? styles.tdOverdue : ''}`}>
                      {l.nextAction || '—'}
                      {overdue ? <AlertTriangle className="inline size-3" aria-hidden="true" /> : ''}
                    </td>
                    <td className={styles.td}>
                      <StageBadge stage={l.stage} />
                    </td>
                    <td className={styles.td}>{l.priority || 'Low'}</td>
                    <td className={styles.td}>
                      <button
                        type="button"
                        className={styles.editIconBtn}
                        title="Download quotation"
                        aria-label={`Download quotation for ${l.name}`}
                        disabled={!config || downloadLeadQuotation.isPending}
                        onClick={() => config && downloadLeadQuotation.mutate({ lead: l, config })}
                      >
                        <Receipt className="size-4" aria-hidden="true" />
                      </button>
                      <button type="button" className={styles.editIconBtn} title="Edit" aria-label={`Edit ${l.name}`} onClick={() => navigate(`${basePath}/${l.id}`)}>
                        <Pencil className="size-4" aria-hidden="true" />
                      </button>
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
            onOpen={() => navigate(`${basePath}/${lead.id}`)}
            selection={{ checked: selected.has(lead.id), onChange: () => toggleSelect(lead.id) }}
            actions={[
              {
                label: 'Quotation', accessibleLabel: `Download quotation for ${lead.name}`, icon: Receipt,
                disabled: !config || downloadLeadQuotation.isPending,
                onClick: () => { if (config) downloadLeadQuotation.mutate({ lead, config }); },
              },
              { label: 'Edit', accessibleLabel: `Edit ${lead.name}`, icon: Pencil, onClick: () => navigate(`${basePath}/${lead.id}`) },
            ]}
          />
        ))}
      </div>

      {profile?.role === 'manager' && (
        <button type="button" className={styles.archivedLink} onClick={() => navigate('/dashboard/pipeline/archived')}>
          View archived leads <ArrowRight className="inline size-4" aria-hidden="true" />
        </button>
      )}
    </div>
    {/* Nested route for a lead's own detail drawer -- see router.tsx's
        own comment. Sibling of .wrap (not inside it) so it renders
        regardless of hasDetailOpen's mobile-hide toggle above.
        PipelineDetailScreen positions itself as a fixed panel (desktop)
        or a plain full-page screen (mobile, via display:contents on its
        own wrappers). */}
    <Outlet />
    </div>
  );
}
