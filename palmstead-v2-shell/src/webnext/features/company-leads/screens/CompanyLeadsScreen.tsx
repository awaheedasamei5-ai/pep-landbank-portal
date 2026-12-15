"use client";

import { Fragment, useEffect, useMemo, useState } from 'react';
import { Outlet, useLocation, useNavigate, useSearchParams } from 'react-router';
import { Archive, BarChart3, Download, Eye, FileText, Pencil, Phone, Receipt, Upload, UserPlus } from 'lucide-react';
import { ghs } from '../../../shared/lib/format';
import { MobileStageSelect, RegisterActionBar } from '../../pipeline/components/MobileRegisterControls';
import controls from '../../pipeline/components/MobileRegisterControls.module.css';
import { PipelineRegisterSearch } from '../../pipeline/components/PipelineRegisterSearch';
import { useClientRegisterNavigation } from '../../pipeline/hooks/useClientRegisterNavigation';
import { LeadRegisterCard } from '../../pipeline/components/LeadRegisterCard';
import { StageBadge } from '../../pipeline/components/StageBadge';
import { qtyOfType } from '../../pipeline/lib/pipelineLogic';
import { StaffPipelineImportCard } from '../../pipeline/components/StaffPipelineImportCard';
import { useAssignLead, useUpdateLead, useDeleteLead } from '../../pipeline/hooks/useLead';
import { useDownloadCompanyLeadsPipeline } from '../../manager/hooks/usePipelineExcel';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { useDownloadLeadQuotationPdf } from '../../quotation/hooks/useQuotationPdf';
import { friendlyError } from '../../../shared/lib/friendlyError';
import { useStaffDirectory } from '../../memos/hooks/useMemos';
import {
  EMPTY_FILTERS,
  STAGE_FUNNEL_LABELS,
  STAGE_FUNNEL_ORDER,
  filterLeads,
  type PipelineFilters,
} from '../../pipeline/lib/pipelineListLogic';
import { useAgentRoster, useAssignCompanyLead, useAssignCompanyLeadHandler, useCanManageCompanyLeads, useSetLeadSource } from '../hooks/useCompanyLeads';
import { LogCallDialog } from '../components/LogCallDialog';
import { CompanyLeadsDashboardPanel } from '../components/CompanyLeadsDashboardPanel';
import { usePipelineRegister } from '../../../shared/hooks/useScopedActivity';
import { visibleBulkSelection } from '../../pipeline/lib/visibleBulkSelection';
import { readPipelineReportingPeriod } from '../../pipeline/lib/pipelineDashboardPeriod';
import { inRange, periodToRange } from '../../../shared/lib/engagementPeriod';
import { companyRegisterSearch, readCompanySignal, type CompanySignal } from '../lib/companyLeadsNavigation';
import { EngagementUnavailable } from '../../../shared/ui/EngagementUnavailable';
import type { Lead } from '../../../types/domain';
import styles from './CompanyLeadsScreen.module.css';

const viewButton = 'min-h-11 rounded-md px-3 text-sm font-medium text-muted-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm focus-visible:outline-2 focus-visible:outline-ring';
const reportButton = 'inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none';

const LEAD_SOURCES = ['Banner', 'Referral', 'Facebook', 'Instagram', 'TikTok', 'Google', 'Website', 'Radio', 'TV', 'Other'] as const;

function exportLeadsCsv(leads: Lead[]) {
  const headers = ['Name', 'Contact', 'Plot type', 'No. plots', 'Stage', 'Priority', 'Grand total', 'Paid', 'Balance', 'Source'];
  const rows = leads.map((l) => [l.name, l.contact, l.plotType, String(l.noPlots), STAGE_FUNNEL_LABELS[l.stage], l.priority || 'Low', String(l.grandTotal), String(l.amtPaid), String(Math.max(l.grandTotal - l.amtPaid, 0)), l.leadSource || '']);
  const csv = [headers, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `company-leads-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// Real agent_key='company' pool (confirmed live): clients who came to the
// company directly, not through a specific agent, sit here until
// assigned. leads_upd_company RLS is the only policy that lets manager/
// elias/emmanuel/elizabeth UPDATE a lead that isn't theirs -- and ONLY
// while its agent_key is still 'company', which is exactly the assign
// action below.
//
// Reuse the Pipeline presentation, but keep the company register and action
// permissions independent. No master/staff hooks are used from this screen.
//
// Ground rule (also explicit, unchanged from the first pass): these
// leads never appear in, or silently enter, any staff member's own
// personal pipeline merely because that staff can view this screen --
// only the real "Assign to agent" action is a genuine ownership transfer
// (Master Spec 17.1: "Assignment changes owner; it must not clone the
// lead"), and bulk import here can never do that reassignment through a
// file (see usePipelineImport's own comment on the `companyOnly` scope).
// This is the one real functional difference from Pipeline (a company
// lead has no owner yet to defer assignment to via the detail drawer's
// own Reassign control the way a normal lead does) -- surfaced here as
// an extra per-row "Assign" action rather than baked into the shared
// list logic itself.
export function CompanyLeadsScreen() {
  const navigate = useNavigate();
  const location = useLocation();
  const canManage = useCanManageCompanyLeads();
  const [search, setSearch] = useSearchParams();
  const basePath = '/dashboard/company-leads';
  const signal = readCompanySignal(search.get('focus'));
  const period = readPipelineReportingPeriod(search.get('report'));
  const cohort = search.get('balanceScope') === 'added';
  function showView(view: 'dashboard' | 'register') {
    const next = new URLSearchParams(search);
    next.set('view', view);
    setSearch(next);
  }
  function signalHref(signal: CompanySignal) {
    const next = new URLSearchParams(search);
    next.set('focus', signal);
    return basePath + companyRegisterSearch(next);
  }
  // Same nested-route split-view trick as My/Master Pipeline and Client
  // Database (see PipelineListScreen's own comment) -- the list stays
  // mounted (and, on desktop, visible) behind a lead's own detail drawer
  // instead of a sibling route unmounting it.
  const hasDetailOpen = /^\/dashboard\/company-leads\/[^/]+$/.test(location.pathname);
  const dashboardView = !hasDetailOpen && search.get('view') !== 'register';
  const openClient = useClientRegisterNavigation(basePath, hasDetailOpen, companyRegisterSearch(search));
  const register = usePipelineRegister('company');
  const { data: leads, isLoading } = register;
  const { data: staff } = useStaffDirectory();
  const assignLead = useAssignLead();
  const updateLead = useUpdateLead();
  const deleteLead = useDeleteLead();
  const downloadCompanyLeads = useDownloadCompanyLeadsPipeline();
  const { data: config } = useConfig();
  const downloadLeadQuotation = useDownloadLeadQuotationPdf();

  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<PipelineFilters>(EMPTY_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showArchive, setShowArchive] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkMode, setBulkMode] = useState<'assign' | 'tag' | 'archive' | null>(null);
  const [bulkValue, setBulkValue] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [callLead, setCallLead] = useState<Lead | null>(null);

  const all = useMemo(() => register.isError || register.isPaused ? [] : leads ?? [], [leads, register.isError, register.isPaused]);
  const sources = useMemo(() => Array.from(new Set(all.map((l) => l.leadSource).filter(Boolean))) as string[], [all]);
  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (dashboardView) return [];
    const range = periodToRange(period);
    const candidates = all.filter((lead) => (!q || lead.name.toLowerCase().includes(q) || lead.contact.includes(q))
      && (!signal || !cohort || inRange(lead.date, range)));
    const signalFilters: PipelineFilters = signal === 'high-priority' ? { ...filters, priority: 'High' }
      : signal === 'allocation-ready' ? { ...filters, allocationReady: 'ready' } : filters;
    return filterLeads(candidates, signalFilters);
  }, [all, q, dashboardView, signal, cohort, period, filters]);
  const selectedRows = useMemo(() => visibleBulkSelection(filtered, selected), [filtered, selected]);
  const activeFilterCount = Object.entries(filters).filter(([k, v]) => (k === 'overdueOnly' ? v === true : v !== '')).length;

  useEffect(() => {
    setQuery('');
    setFilters(EMPTY_FILTERS);
  }, [signal]);

  useEffect(() => {
    if (bulkBusy || selectedRows.length === selected.size) return;
    setSelected(new Set(selectedRows.map((lead) => lead.id)));
    setBulkMode(null);
    setBulkValue('');
  }, [bulkBusy, selectedRows, selected]);

  function clearSignal() {
    const next = new URLSearchParams(search);
    next.delete('focus');
    next.set('view', 'register');
    setSearch(next);
  }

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
    for (const { id } of selectedRows) {
      await assignLead.mutateAsync({ id, agentKey: target.key }).catch(() => {});
    }
    setBulkBusy(false);
    clearBulk();
  }

  async function runBulkTag() {
    const tag = bulkValue.trim();
    if (!tag) return;
    setBulkBusy(true);
    for (const lead of selectedRows) {
      const { id } = lead;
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
    for (const { id } of selectedRows) {
      await deleteLead.mutateAsync({ id, reason }).catch(() => {});
    }
    setBulkBusy(false);
    clearBulk();
  }

  const registerReports = <>
          <button type="button" className={`${reportButton} border-blue-500/25 bg-blue-500/5 text-blue-700 dark:text-blue-300`} onClick={() => navigate('/dashboard/company-leads/calls')}>
            <Phone className="size-4" aria-hidden="true" /> Call Log
          </button>
          <button type="button" className={`${reportButton} border-teal-500/25 bg-teal-500/5 text-teal-700 dark:text-teal-300`} onClick={() => navigate('/dashboard/company-leads/analytics')}>
            <BarChart3 className="size-4" aria-hidden="true" /> Analytics
          </button>
          <button type="button" className={`${reportButton} border-violet-500/25 bg-violet-500/5 text-violet-700 dark:text-violet-300`} onClick={() => navigate('/dashboard/company-leads/reports')}>
            <FileText className="size-4" aria-hidden="true" /> Sales report
          </button>
  </>;

  return (
    <div className={`${styles.pageRow} ${hasDetailOpen ? styles.pageRowSplit : ''}`}>
    <div className={`${styles.wrap} ${hasDetailOpen ? `${styles.wrapHiddenMobile} ${styles.wrapWithDrawer}` : ''}`}>
      <header className={styles.head}>
        <div>
          <h1 className={styles.title}>Company Leads</h1>
          <p className={styles.sub}>{register.isError || register.isPaused ? 'Lead count unavailable' : isLoading ? 'Loading company leads…' : dashboardView ? 'Leads owned by the company, not staff pipelines' : `${filtered.length.toLocaleString('en-GH')} company lead${filtered.length === 1 ? '' : 's'}`}</p>
        </div>
      </header>

      <nav aria-label="Company Leads views" className="mb-4 flex w-fit max-w-full flex-wrap gap-1 rounded-lg border bg-muted/40 p-1">
        <button type="button" className={viewButton} aria-pressed={dashboardView} disabled={hasDetailOpen} onClick={() => showView('dashboard')}>Company dashboard</button>
        <button type="button" className={viewButton} aria-pressed={!dashboardView} disabled={hasDetailOpen} onClick={() => showView('register')}>Client register</button>
      </nav>

      {dashboardView ? (
        <CompanyLeadsDashboardPanel
          register={register}
          period={period}
          cohort={cohort}
          search={search}
          onSearchChange={(next) => setSearch(next, { replace: true })}
          highPriorityHref={signalHref('high-priority')}
          allocationReadyHref={signalHref('allocation-ready')}
        />
      ) : <section aria-label="Company Leads client register">
      <section aria-label="Company Leads register tools" className={`mb-4 grid gap-2 rounded-xl border bg-card p-3 sm:p-4 ${controls.shell}`}>
        <RegisterActionBar add={<button type="button" className={styles.addBtn} onClick={() => navigate('/dashboard/pipeline/new', { state: { returnTo: basePath + '?view=register', agentKeyOverride: 'company' } })}>+ Add lead</button>}>
          {canManage && <button type="button" className={styles.addBtn} aria-expanded={showImport} aria-controls="company-leads-import" onClick={() => setShowImport((value) => !value)}>
            <Upload className="size-4" aria-hidden="true" /> Import workbook
          </button>}
          <button type="button" className={styles.addBtn} disabled={downloadCompanyLeads.isPending} onClick={() => downloadCompanyLeads.mutate()}>
            <Download className="size-4" aria-hidden="true" /> Export workbook
          </button>
          {canManage && <button type="button" className={styles.addBtn} aria-expanded={showArchive} aria-controls="company-leads-archive" onClick={() => setShowArchive((value) => !value)}>
            <Archive className="size-4" aria-hidden="true" /> Archive leads
          </button>}
          <div className={controls.mobileOnly} role="group" aria-label="Company Leads reports">{registerReports}</div>
        </RegisterActionBar>
        {canManage && <div id="company-leads-import" hidden={!showImport}>{showImport && <StaffPipelineImportCard companyOnly />}</div>}
        {downloadCompanyLeads.isError && <p role="alert" className={styles.emptyMsg}>{friendlyError(downloadCompanyLeads.error, 'Could not build the export.')}</p>}
      </section>
      {canManage && <section id="company-leads-archive" hidden={!showArchive} aria-label="Archive company leads" className="mb-4 rounded-lg border bg-card p-4">
        <h2 className="text-sm font-semibold">Remove leads from the active Company Leads register</h2>
        <p className="mt-1 text-sm text-muted-foreground">Select leads in the register, then choose Archive. This is not permanent deletion.</p>
      </section>}

      <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 ${controls.searchRow}`}>
        <div className="min-w-0 flex-1 basis-64"><PipelineRegisterSearch value={query} onChange={setQuery} /></div>
        <div className={`flex min-w-0 flex-wrap gap-2 ${controls.desktopOnly}`} aria-label="Company Leads reports">{registerReports}        </div>
      </div>
      {signal && <div className="mb-3 flex flex-wrap items-center gap-2 px-1 text-sm">
        <strong>{signal === 'high-priority' ? 'High priority' : 'Allocation ready'}</strong>
        {cohort && <span className="text-muted-foreground">Added in the selected reporting period</span>}
        <button type="button" className="min-h-11 px-2 text-primary underline" onClick={clearSignal}>Clear dashboard filter</button>
      </div>}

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
      <button type="button" className={styles.filterToggle} aria-expanded={showFilters} aria-controls="company-leads-filters" onClick={() => setShowFilters((v) => !v)}>
        Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
      </button>
      </div>

      {showFilters && (
        <div id="company-leads-filters" className={styles.filterPanel}>
          <div className={styles.filterGrid}>
            <label className={styles.filterField}>
              <span>Priority</span>
              <select value={signal === 'high-priority' ? 'High' : filters.priority} disabled={signal === 'high-priority'} onChange={(e) => setFilters((f) => ({ ...f, priority: e.target.value }))}>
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
              <select value={signal === 'allocation-ready' ? 'ready' : filters.allocationReady} disabled={signal === 'allocation-ready'} onChange={(e) => setFilters((f) => ({ ...f, allocationReady: e.target.value as PipelineFilters['allocationReady'] }))}>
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

      {canManage && selectedRows.length > 0 && (
        <div className={styles.bulkBar}>
          {!bulkMode ? (
            <>
              <span className={styles.bulkCount}>{selectedRows.length} selected</span>
              <div className={styles.bulkActions}>
                <button type="button" className={styles.bulkBtn} onClick={() => exportLeadsCsv(selectedRows)}>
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
                  <option value="">Reassign {selectedRows.length} lead(s) to…</option>
                  {(staff ?? []).filter((s) => s.role === 'agent').map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
              {bulkMode === 'tag' && <input className={styles.bulkInput} placeholder="Tag to add, e.g. VIP" value={bulkValue} onChange={(e) => setBulkValue(e.target.value)} />}
              {bulkMode === 'archive' && <input className={styles.bulkInput} placeholder="Reason for archiving (required)" value={bulkValue} onChange={(e) => setBulkValue(e.target.value)} />}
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

      {register.isError || register.isPaused ? <EngagementUnavailable register onRetry={() => { void register.refetch(); }} />
        : isLoading ? <p role="status" className={styles.emptyMsg}>Loading company leads…</p>
        : leads && filtered.length === 0 && <p className={styles.emptyMsg}>{all.length === 0 ? 'No company leads yet.' : 'No leads match these filters.'}</p>}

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
              {filtered.map((l) => (
                  <Fragment key={l.id}>
                    <tr className={styles.tr}>
                      <td className={styles.td}>
                        {canManage && <input type="checkbox" checked={selected.has(l.id)} aria-label={`Select ${l.name}`} onChange={() => toggleSelect(l.id)} />}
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
                        <button type="button" className={styles.editIconBtn} title="Log a call" aria-label={`Log a call with ${l.name}`} onClick={() => setCallLead(l)}>
                          <Phone className="size-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className={styles.editIconBtn}
                          title="Download quotation"
                          aria-label={`Download quotation for ${l.name}`}
                          disabled={!config || downloadLeadQuotation.isPending}
                          onClick={() => config && downloadLeadQuotation.mutate({ lead: l, config })}
                        >
                          <span aria-hidden="true" className={styles.quoteGlyph}>₵</span>
                        </button>
                        <button type="button" className={styles.editIconBtn} title={canManage ? 'Edit' : 'View'} aria-label={`${canManage ? 'Edit' : 'View'} ${l.name}`} data-client-entry="true" onClick={(event) => openClient(l.id, event.currentTarget)}>
                          {canManage ? <Pencil className="size-3.5" aria-hidden="true" /> : <Eye className="size-3.5" aria-hidden="true" />}
                        </button>
                        {canManage && <button
                          type="button"
                          className={styles.editIconBtn}
                          title="Assign to agent"
                          aria-label={`Assign ${l.name} to an agent`}
                          onClick={() => setExpandedId((cur) => (cur === l.id ? null : l.id))}
                        >
                          <UserPlus className="size-3.5" aria-hidden="true" />
                        </button>}
                        </div>
                      </td>
                    </tr>
                    {canManage && expandedId === l.id && (
                      <tr>
                        <td className={`${styles.td} ${styles.expandedTd}`} colSpan={10}>
                          <LeadAssignPanel lead={l} onDone={() => setExpandedId(null)} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
              ))}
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
            selection={canManage ? { checked: selected.has(lead.id), onChange: () => toggleSelect(lead.id) } : undefined}
            actions={[
              { label: 'Log a call', accessibleLabel: `Log a call with ${lead.name}`, icon: Phone, onClick: () => setCallLead(lead) },
              {
                label: 'Quotation', accessibleLabel: `Download quotation for ${lead.name}`, icon: Receipt, glyph: '₵',
                disabled: !config || downloadLeadQuotation.isPending,
                onClick: () => { if (config) downloadLeadQuotation.mutate({ lead, config }); },
              },
              ...(canManage ? [{
                label: 'Assign', accessibleLabel: `Assign ${lead.name} to an agent`, icon: UserPlus,
                expanded: expandedId === lead.id,
                onClick: () => setExpandedId((current) => (current === lead.id ? null : lead.id)),
              }] : []),
            ]}
          >
            {canManage && expandedId === lead.id && <LeadAssignPanel lead={lead} onDone={() => setExpandedId(null)} />}
          </LeadRegisterCard>
        ))}
      </div>
      </section>}
    </div>
    {callLead && <LogCallDialog lead={callLead} open={!!callLead} onOpenChange={(open) => !open && setCallLead(null)} />}
    {/* Nested route for a lead's own detail drawer -- sibling of .wrap
        (not inside it) so it renders regardless of hasDetailOpen's
        mobile-hide toggle above, same structure as PipelineListScreen's
        own Outlet. */}
    <Outlet />
    </div>
  );
}

// Which of the two real "assign" actions is showing: 'choose' asks Move
// vs Assign-only first (the user's own explicit two-option request --
// Move is a real ownership transfer into the staff's personal pipeline,
// Assign-only hands it to them for follow-up but leaves it here in
// Company Leads), 'move'/'handle' then show the agent picker for
// whichever was chosen. Also carries the source-select action, since
// both live in the same expandable per-lead panel.
type AssignStep = 'choose' | 'move' | 'handle' | 'source';

function LeadAssignPanel({ lead, onDone }: { lead: Lead; onDone: () => void }) {
  const { data: agents } = useAgentRoster();
  const assign = useAssignCompanyLead();
  const assignHandler = useAssignCompanyLeadHandler();
  const setSource = useSetLeadSource();
  const [step, setStep] = useState<AssignStep>('choose');
  const handlerName = lead.assignedAgentKey ? (agents?.find((a) => a.key === lead.assignedAgentKey)?.name ?? lead.assignedAgentKey) : null;

  return (
    <div className={styles.assignPanel}>
      {handlerName && (
        <span className={styles.hint} style={{ flex: '1 1 100%' }}>
          Currently handled by {handlerName} (still in Company Leads).{' '}
          <button type="button" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'inherit', textDecoration: 'underline' }} onClick={() => assignHandler.mutate({ id: lead.id, agentKey: null })}>
            Unassign
          </button>
        </span>
      )}
      {step === 'choose' && (
        <>
          <p className={styles.hint}>Move transfers ownership into their own pipeline. Assign just hands it to them for follow-up -- it stays here in Company Leads.</p>
          <div className={styles.discModeRow}>
            <button type="button" className={styles.discModeChip} onClick={() => setStep('move')}>
              Move to their pipeline
            </button>
            <button type="button" className={styles.discModeChip} onClick={() => setStep('handle')}>
              Assign, keep in Company Leads
            </button>
            <button type="button" className={styles.discModeChip} onClick={() => setStep('source')}>
              {lead.leadSource ? 'Change source' : 'Set source'}
            </button>
          </div>
          <button type="button" className={styles.cancelBtn} onClick={onDone}>
            Close
          </button>
        </>
      )}
      {(step === 'move' || step === 'handle') && (
        <>
          <select
            className={styles.select}
            defaultValue=""
            onChange={(e) => {
              if (!e.target.value) return;
              if (step === 'move') assign.mutate({ id: lead.id, agentKey: e.target.value }, { onSuccess: onDone });
              else assignHandler.mutate({ id: lead.id, agentKey: e.target.value }, { onSuccess: onDone });
            }}
          >
            {/* Not `disabled` -- a disabled first option lets the browser
                auto-select the next enabled one instead (observed live:
                the dropdown opened already showing "Elias Torgbuivi" as
                selected), which would silently require re-selecting the
                same agent to fire onChange at all if that's who you meant. */}
            <option value="">Choose an agent…</option>
            {agents?.map((a) => (
              <option key={a.key} value={a.key}>
                {a.name}
              </option>
            ))}
          </select>
          <button type="button" className={styles.cancelBtn} onClick={() => setStep('choose')}>
            Back
          </button>
        </>
      )}
      {step === 'source' && (
        <>
          <select
            className={styles.sourceSelect}
            value={lead.leadSource ?? ''}
            onChange={(e) => {
              if (e.target.value) setSource.mutate({ id: lead.id, source: e.target.value }, { onSuccess: onDone });
            }}
          >
            <option value="">Where did they hear about us?</option>
            {LEAD_SOURCES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <button type="button" className={styles.cancelBtn} onClick={() => setStep('choose')}>
            Back
          </button>
        </>
      )}
    </div>
  );
}

