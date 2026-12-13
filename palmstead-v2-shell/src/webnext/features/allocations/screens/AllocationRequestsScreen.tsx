"use client";

import { useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, Check, Search, Sparkles } from 'lucide-react';
import { useNavigate } from 'react-router';
import { ghs } from '../../../shared/lib/format';
import { friendlyError } from '../../../shared/lib/friendlyError';
import { loadImageAsDataUri } from '../../../shared/lib/image';
import { PeriodFilterBar } from '../../../shared/ui/PeriodFilterBar';
import { inPeriodRange, usePeriodFilter } from '../../../shared/lib/periodFilter';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useLeads } from '../../pipeline/hooks/useLeads';
import { getDataSource } from '../../../data/source';
import { useLead } from '../../pipeline/hooks/useLead';
import { usePlots, useSplitPlot } from '../../plots/hooks/usePlots';
import { allocationUnitsNeeded, computeAllocationEligibility } from '../../pipeline/lib/pipelineLogic';
import { formatPipelineAmount } from '../../pipeline/lib/pipelineOverviewPresentation';
import { candidatesForUnit, nearbyCandidates, searchCandidates, suggestAlternatives, suggestSet } from '../lib/suggestionEngine';
import { combosAreComplete, decodeSuggestionCombos, emptyCombos, encodeSuggestionCombos, lockedPlotNumbers } from '../lib/suggestionCombos';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { useIsAgentOnLeaveToday } from '../../leave/hooks/useLeaveRequests';
import { techBaseAreaSqft, techHalfAreaSqft } from '../../quotation/lib/quotationLogic';
import {
  useAllocationRequests,
  useAnalyzeAllocationAuthDoc,
  useCanAllocatePlots,
  useConfirmAllocation,
  useCreateAllocationRequest,
  useDeleteAllocationRequest,
  useEditAllocatedPlot,
  useFlagAllocation,
  useResolveAllocationFlag,
  useRevertAllocation,
  useSendBackAllocation,
  useSuggestAllocationPlots,
  useUploadAllocationAuthDoc,
} from '../hooks/useAllocationRequests';
import { allocationHistory, allocationSuggestionKey } from '../lib/allocationWorkflowEvidence';
import { allocationAuthFilename, buildAllocationAuthorizationPdf } from '../lib/allocationAuthPdf';
import type { AllocationRequest, Lead, Plot, PlotType } from '../../../types/domain';
import styles from './AllocationRequestsScreen.module.css';

type ReviewAllocationRequest = AllocationRequest & { authorizationReviewId?: string | null };

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

// Real 3-stage workflow (confirmed live against the actual confirm_
// allocation/edit_allocated_plot/revert_allocation/delete_allocation RPCs,
// ported to staging for this pass -- they never existed there before):
// Pending -> (staff suggest 1-3 real candidate plots, an Authorization form
// gets physically signed) Awaiting Authorization -> (staff confirm what was
// approved) Allocated, which is the only point the real `plots` table gets
// synced. Flagging/fix-resubmit is a real plain-update side path for "this
// request has a data problem, fix it before I suggest plots." PDF
// generation (Authorization form / Allocation confirmation) and "send to
// agent's chat" are deliberately deferred -- separable, jsPDF-based work,
// same scoping discipline as Contract-of-sale's PDF-less first pass.
export function AllocationRequestsScreen() {
  const queue = useAllocationRequests();
  const { data: config } = useConfig();
  const ready = queue.isSuccess && !queue.isFetching && !queue.isPaused;
  const requests = queue.isSuccess ? queue.data : undefined;
  const canAllocate = useCanAllocatePlots();
  const [showForm, setShowForm] = useState(false);

  const allAllocated = (requests ?? []).filter((r) => r.status === 'Allocated').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // Real user ask: "the tile list format of the data is not sustainable
  // in the long run... it should be in build in filters where only
  // recent (this month) data or history is shown." Only "Already
  // allocated" grows unbounded over time -- Pending/Awaiting are active
  // work queues, filtering those would hide real work still to be done.
  const allocatedPeriod = usePeriodFilter();
  const allocated = allAllocated.filter((r) => inPeriodRange(r.resolvedAt ?? r.createdAt, allocatedPeriod.range));
  const byLead = new Map<string, AllocationRequest[]>();
  for (const row of requests ?? []) {
    const existing = byLead.get(row.leadId);
    if (existing) existing.push(row);
    else byLead.set(row.leadId, [row]);
  }
  const leadWork = [...byLead.values()].map(allocationHistory);
  const conflicts = leadWork.filter((lead) => lead.conflict).flatMap((lead) => lead.open);
  const open = leadWork.filter((lead) => !lead.conflict && lead.allocated.length === 0).flatMap((lead) => lead.open);
  const orderPaid = (a: AllocationRequest, b: AllocationRequest) => (b.percentPaid ?? 0) - (a.percentPaid ?? 0);
  const pending = open.filter((row) => row.status === 'Pending').sort(orderPaid);
  const awaiting = open.filter((row) => row.status === 'Awaiting Authorization').sort(orderPaid);

  return (
    <div className={styles.wrap}>
      <div className={styles.head}>
        <div>
          <h1 className={styles.title}>Allocations</h1>
          <p className={styles.sub}>
            {ready ? `${pending.length} awaiting suggestion · ${awaiting.length} awaiting sign-off` : "Allocation counts unavailable"}
          </p>
        </div>
        <button type="button" className={styles.addBtn} disabled={!ready && !showForm} onClick={() => setShowForm((v) => !v)}>
          {showForm ? 'Cancel' : '+ Request allocation'}
        </button>
      </div>

      {showForm && <NewRequestForm onDone={() => setShowForm(false)} />}
      {queue.isError && (
        <div className={styles.list}>
          <p role="alert" className={styles.errorMsg}>Allocation requests could not be verified.</p>
          <button type="button" className={styles.changeBtn} onClick={() => void queue.refetch()}>Retry allocation requests</button>
        </div>
      )}
      {!queue.isError && !ready && <p role="status" className={styles.emptyMsg}>Checking allocation requests…</p>}
      {conflicts.length > 0 && (
        <div className={styles.list}>
          <h2 className={styles.sectitle}>Conflicting requests need review</h2>
          <p className={styles.errorMsg}>Open requests for these clients overlap. Review the history before advancing them.</p>
          {conflicts.map((row) => <p key={row.id} className={styles.meta}>{row.clientName} · {row.status} · {row.id}</p>)}
        </div>
      )}

      <div className={styles.sectitle}>Pending</div>
      <div className={styles.list}>
        {ready && pending.length === 0 && <p className={styles.emptyMsg}>
          {config ? `Nothing pending. The configured payment threshold is ${config.allocationThresholdPct}%.` : 'Nothing pending.'}
        </p>}
        {pending.map((r) => (
          <RequestRow key={r.id} request={r} canAllocate={canAllocate} queueReady={ready} />
        ))}
      </div>

      <div className={styles.sectitle}>Awaiting Management sign-off</div>
      <div className={styles.list}>
        {ready && awaiting.length === 0 && <p className={styles.emptyMsg}>None right now.</p>}
        {awaiting.map((r) => (
          <RequestRow key={r.id} request={r} canAllocate={canAllocate} queueReady={ready} />
        ))}
      </div>

      <div className={styles.sectitle}>Already allocated</div>
      <PeriodFilterBar state={allocatedPeriod} resultCount={allocated.length} totalCount={allAllocated.length} />
      <div className={styles.list}>
        {allAllocated.length === 0 && ready && <p className={styles.emptyMsg}>No allocations yet.</p>}
        {allAllocated.length > 0 && allocated.length === 0 && ready && (
          <p className={styles.emptyMsg}>No allocations for {allocatedPeriod.label}. Widen the filter above to see older ones.</p>
        )}
        {allocated.map((r) => (
          <RequestRow key={r.id} request={r} canAllocate={canAllocate} queueReady={ready} />
        ))}
      </div>
    </div>
  );
}

// Master Spec 7.3's eligibility gate applies here too, not just on the
// lead's own page (PipelineDetailScreen's AllocationEligibilitySection) --
// otherwise the threshold is trivially bypassed by using this picker
// instead. It uses the same posted balance and threshold as the Pipeline.
function NewRequestForm({ onDone }: { onDone: () => void }) {
  const { data: leads } = useLeads();
  const { data: config } = useConfig();
  const create = useCreateAllocationRequest();
  const [query, setQuery] = useState('');
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const exact = useLead(selectedLead?.id ?? '', 'pipeline');
  const existingQuery = useAllocationRequests(selectedLead?.id ?? '');
  const ready = exact.isSuccess && exact.isFetchedAfterMount && !exact.isFetching && !exact.isPaused &&
    existingQuery.isSuccess && !existingQuery.isFetching && !existingQuery.isPaused;
  const verifiedLead = ready ? exact.data : null;

  const q = query.trim().toLowerCase();
  const matches = q ? (leads ?? []).filter((l) => l.name.toLowerCase().includes(q) || l.contact.includes(q)).slice(0, 8) : [];

  const eligibility = verifiedLead && config ? computeAllocationEligibility(config, verifiedLead) : null;
  const history = allocationHistory(existingQuery.data ?? []);
  const existing = history.allocated[0] ?? history.active[0];

  function submit() {
    if (!verifiedLead || !eligibility?.complete || existing || create.isPending) return;
    create.mutate({ leadId: verifiedLead.id }, { onSuccess: onDone });
  }

  return (
    <div className={styles.formCard}>
      {!selectedLead ? (
        <>
          <input className={styles.input} placeholder="Search your clients by name or contact…" value={query} onChange={(e) => setQuery(e.target.value)} />
          {matches.length > 0 && (
            <div className={styles.pickerList}>
              {matches.map((l) => (
                <button key={l.id} type="button" className={styles.pickerRow} onClick={() => setSelectedLead(l)}>
                  <div className={styles.pickerName}>{l.name}</div>
                  <div className={styles.pickerMeta}>
                    {l.contact} &middot; {ghs(l.amtPaid)} of {ghs(l.grandTotal)} paid
                  </div>
                </button>
              ))}
            </div>
          )}
          {q && matches.length === 0 && <p className={styles.noMatch}>No clients match &quot;{query}&quot;.</p>}
        </>
      ) : (
        <>
          <div className={styles.selectedLead}>
            <div className={styles.pickerName}>{selectedLead.name}</div>
            <button type="button" className={styles.changeBtn} disabled={create.isPending} onClick={() => {
              create.reset();
              setSelectedLead(null);
            }}>
              Change
            </button>
          </div>
          {(exact.isError || existingQuery.isError) && (
            <p role="alert" className={styles.errorMsg}>
              Client or allocation records could not be verified.{' '}
              <button type="button" className={styles.changeBtn} onClick={() => {
                void exact.refetch();
                void existingQuery.refetch();
              }}>Retry request checks</button>
            </p>
          )}
          {ready && !verifiedLead && <p role="alert" className={styles.errorMsg}>The client is no longer available.</p>}
          {eligibility && !eligibility.complete && (
            <p className={styles.noMatch}>
              GHS {formatPipelineAmount(eligibility.paid)} of GHS {formatPipelineAmount(eligibility.target)} ({config?.allocationThresholdPct}% target) paid — GHS {formatPipelineAmount(eligibility.remaining)} more needed before this client is eligible for allocation.
            </p>
          )}
          {existing && !create.isError && (
            <p className={styles.noMatch}>
              {existing.status === 'Allocated'
                ? `${selectedLead.name} already has an allocated plot. Check Already allocated below.`
                : 'This client already has an active allocation request.'}
            </p>
          )}
          {create.isError && <p role="alert" className={styles.errorMsg}>{friendlyError(create.error, 'Failed to request allocation')}</p>}
          <button type="button" className={styles.submitBtn} disabled={!eligibility?.complete || !!existing || create.isPending} onClick={submit}>
            {create.isPending ? 'Sending…' : 'Send request'}
          </button>
        </>
      )}
    </div>
  );
}

function RequestRow({ request, canAllocate, queueReady }: { request: AllocationRequest; canAllocate: boolean; queueReady: boolean }) {
  const profile = useSessionStore((s) => s.profile);
  const [open, setOpen] = useState(false);
  const needsLead = open && request.status !== 'Allocated' && canAllocate;
  const leadQuery = useLead(needsLead ? request.leadId : '');
  const verified = leadQuery.isSuccess && leadQuery.isFetchedAfterMount && !leadQuery.isFetching;
  const lead = verified ? leadQuery.data : null;

  const isOwnAgent = profile?.key === request.agentKey;

  return (
    <div className={styles.row}>
      <button type="button" className={styles.rowTop} style={{ width: '100%', background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }} onClick={() => setOpen((v) => !v)}>
        <span className={styles.avatar}>{initials(request.clientName)}</span>
        <div className={styles.rowMain}>
          <div className={styles.name}>{request.clientName}</div>
          <div className={styles.meta}>
            {request.agentName} &middot; {request.percentPaid ?? 0}% paid ({ghs(request.amtPaid ?? 0)} of {ghs(request.grandTotal ?? 0)})
          </div>
        </div>
        {request.status === 'Allocated' ? (
          <span className={styles.doneTag}>Plot {request.plotNumber}</span>
        ) : request.status === 'Awaiting Authorization' ? (
          <span className={styles.pendingTag}>Awaiting sign-off</span>
        ) : (
          <span className={styles.pendingTag}>Pending</span>
        )}
      </button>

      {request.flagReason && (
        <div className={styles.flagBanner}>
          <AlertTriangle className="inline size-3" aria-hidden="true" /> {request.flagReason} — flagged by {request.flaggedBy}
        </div>
      )}

      {open && (
        <div className={styles.detail}>
          {request.status === 'Pending' && request.flagReason && isOwnAgent && <FixResubmit request={request} />}
          {request.status === 'Pending' && request.flagReason && !isOwnAgent && <p className={styles.emptyMsg}>Waiting on {request.agentName} to fix and resubmit.</p>}
          {request.status === 'Pending' && !request.flagReason && canAllocate && lead && <SuggestPanel request={request} lead={lead} />}
          {request.status === 'Awaiting Authorization' && canAllocate && lead && <AwaitingPanel request={request} lead={lead} queueReady={queueReady} />}
          {needsLead && !lead && (leadQuery.isError || verified
            ? <p role="alert" className={styles.errorMsg}>The linked client could not be verified.{' '}
                <button type="button" className={styles.changeBtn} onClick={() => void leadQuery.refetch()}>Retry client check</button>
              </p>
            : <p role="status" className={styles.emptyMsg}>Checking linked client…</p>)}
          {request.status === 'Allocated' && canAllocate && <AllocatedPanel request={request} />}
        </div>
      )}
    </div>
  );
}

function SuggestPanel({ request, lead }: { request: AllocationRequest; lead: Lead | null }) {
  const navigate = useNavigate();
  const { data: plots } = usePlots();
  const { data: config } = useConfig();
  const { data: allRequests } = useAllocationRequests();
  const suggest = useSuggestAllocationPlots();
  const flag = useFlagAllocation();
  const split = useSplitPlot();
  const [flagging, setFlagging] = useState(false);
  const [reason, setReason] = useState('Payment amount looks wrong');
  const [detail, setDetail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showPartials, setShowPartials] = useState(false);
  const [splitError, setSplitError] = useState<string | null>(null);
  // Real user ask: before searching inventory, ask which section(s) to
  // suggest from instead of always searching the whole company-wide
  // inventory. '' means "All sections" -- the previous, only behavior.
  const [section, setSection] = useState('');
  const [openCombo, setOpenCombo] = useState(0);

  const sections = Array.from(new Set((plots ?? []).map((p) => p.section).filter((s): s is string => !!s))).sort();

  const units = allocationUnitsNeeded(lead?.noPlots ?? 1);
  const multi = units.length > 1;
  const slotsPerCombo = units.length;

  const std = { fullWidthFt: config?.techFullPlotWidthFt ?? 70, fullLengthFt: config?.techFullPlotLengthFt ?? 100, halfWidthFt: config?.techHalfPlotWidthFt ?? 50, halfLengthFt: config?.techHalfPlotLengthFt ?? 70 };

  // Real client request: EVERY allocation now needs 3 complete
  // alternative combos (not 3 loose single plots, and not just 1 combo
  // for a multi-unit lead) before Management can sign off -- see
  // suggestionCombos.ts's own comment for the exact encoding this
  // produces/reads.
  const [combos, setCombos] = useState<string[][]>(() => emptyCombos(slotsPerCombo));
  const complete = combosAreComplete(combos, slotsPerCombo);
  const filledCount = combos.filter((c) => c.every((v) => v.trim())).length;

  // Real user ask: a plot already suggested (saved, awaiting Management
  // sign-off) on ANOTHER client's request shouldn't be offered again here
  // until that request is resolved -- see lockedPlotNumbers's own comment.
  const locked = lockedPlotNumbers(allRequests ?? [], request.id);
  const lockedIds = new Set((plots ?? []).filter((p) => locked.has(p.plotNumber.toLowerCase())).map((p) => p.id));

  function setSlot(comboIdx: number, slotIdx: number, plotNumber: string) {
    setCombos((prev) => prev.map((combo, ci) => (ci === comboIdx ? combo.map((v, si) => (si === slotIdx ? plotNumber : v)) : combo)));
  }

  // Real user scenario: a client who already holds one or more Partial
  // Plots (bought irregular fragments earlier) needing to know that
  // before suggesting more -- matched the same way Plot Inventory's own
  // owner-clustering does (client_name match), purely informational.
  const clientPartialHoldings = lead
    ? (plots ?? []).filter((p) => p.plotType === 'Partial Plot' && p.clientName && p.clientName.trim().toLowerCase() === lead.name.trim().toLowerCase())
    : [];

  function realAreaSqft(p: Plot): number {
    if (p.areaSqft != null) return p.areaSqft;
    return p.widthFt != null && p.lengthFt != null ? p.widthFt * p.lengthFt : 0;
  }
  // "Browse partial plots" targets whichever combo is currently open, its
  // own first still-empty slot -- same real min-area filtering already
  // fixed (a Half Plot slot only shows partials >= half a plot's area, a
  // Full Plot slot only shows partials >= a full plot's).
  const browseSlotIdx = (() => {
    const idx = combos[openCombo]?.findIndex((v) => !v.trim()) ?? -1;
    return idx === -1 ? 0 : idx;
  })();
  const browseUnit: PlotType = units[browseSlotIdx] ?? 'Full Plot';
  const baseAreaSqft = config ? techBaseAreaSqft(config) : 0;
  const halfAreaSqft = config ? techHalfAreaSqft(config) : 0;
  const minAreaForBrowse = browseUnit === 'Half Plot' ? halfAreaSqft : baseAreaSqft;
  const allAvailablePartials = (plots ?? []).filter((p) => p.plotType === 'Partial Plot' && p.status === 'Available' && !locked.has(p.plotNumber.toLowerCase()));
  const availablePartials = allAvailablePartials.filter((p) => minAreaForBrowse <= 0 || realAreaSqft(p) >= minAreaForBrowse);
  const tooSmallCount = allAvailablePartials.length - availablePartials.length;

  // Splitting only lives in Plot Inventory today -- this is the same real
  // split_plot_for_half_sale RPC (via useSplitPlot), just reachable from
  // inside the flow that actually needs it: staff suggesting a Half Plot
  // for a client with no half currently Available, but a splittable Full
  // Plot on hand. The resulting half's own number auto-fills the slot so
  // there's no app-switch and no re-typing.
  async function splitAndFill(comboIdx: number, slotIdx: number, plotId: string) {
    setSplitError(null);
    try {
      const r = await split.mutateAsync(plotId);
      const half = r.plotA ?? r.plotB;
      if (half) setSlot(comboIdx, slotIdx, half.plotNumber);
    } catch (e) {
      setSplitError(friendlyError(e, 'Failed to split plot'));
    }
  }

  // Real client request: one click builds a genuine starting point for
  // all 3 required combos at once (each one different -- a plot already
  // used in an earlier combo is excluded from the next), which staff then
  // reviews/overrides slot by slot rather than typing 3 full combos from
  // nothing every time.
  function autoSuggestAll() {
    if (!plots) return;
    const sec = section || undefined;
    const used = new Set<string>(lockedIds);
    const next: string[][] = [];
    for (let c = 0; c < 3; c++) {
      const combo: string[] = [];
      for (const unit of units) {
        const best = candidatesForUnit(plots, unit, undefined, sec, used, std)[0] ?? null;
        combo.push(best?.plot.plotNumber ?? '');
        if (best) used.add(best.plot.id);
      }
      next.push(combo);
    }
    setCombos(next);
  }

  function fillFromBrowse(plotNumber: string) {
    setSlot(openCombo, browseSlotIdx, plotNumber);
  }

  async function submit() {
    setError(null);
    if (!complete) {
      setError(`All 3 suggestions need every unit filled in before Management can sign off — ${filledCount} of 3 complete.`);
      return;
    }
    try {
      await suggest.mutateAsync({ id: request.id, plotNumbers: [encodeSuggestionCombos(combos)] });
    } catch (e) {
      setError(friendlyError(e, 'Failed to suggest plots'));
    }
  }

  if (flagging) {
    return (
      <div className={styles.suggestForm}>
        <label className={styles.fieldLabel}>Reason</label>
        <select className={styles.input} value={reason} onChange={(e) => setReason(e.target.value)}>
          <option>Payment amount looks wrong</option>
          <option>Plot type or count mismatch</option>
          <option>Client details incomplete</option>
          <option>Other</option>
        </select>
        <input className={styles.input} placeholder="Details (optional)" value={detail} onChange={(e) => setDetail(e.target.value)} style={{ marginTop: 8 }} />
        <div className={styles.allocateActions} style={{ marginTop: 10 }}>
          <button
            type="button"
            className={styles.confirmBtn}
            disabled={flag.isPending}
            onClick={() => flag.mutateAsync({ id: request.id, reason: detail ? `${reason} — ${detail}` : reason }).then(() => setFlagging(false))}
          >
            {flag.isPending ? 'Sending…' : 'Send & flag'}
          </button>
          <button type="button" className={styles.cancelBtn} onClick={() => setFlagging(false)}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.suggestForm}>
      <p className={styles.helpText}>
        {multi
          ? `This client is buying ${units.length} units (${units.join(' + ')}). Build 3 complete alternative combos below — Management picks one to sign off.`
          : 'Build 3 alternative candidate plots below — Management picks one to sign off.'}
      </p>
      {!multi && (
        <p className={styles.helpText} style={{ marginTop: -6 }}>
          Client buying more than one plot?{' '}
          <button type="button" className={styles.inlineLink} onClick={() => navigate(`/dashboard/pipeline/${request.leadId}`)}>
            Set the plot count on their lead <ArrowRight className="inline size-3" aria-hidden="true" />
          </button>{' '}
          — this panel will ask for one slot per unit automatically.
        </p>
      )}
      {sections.length > 0 && (
        <div style={{ marginBottom: 8 }}>
          <label className={styles.fieldLabel} htmlFor="allocation-suggest-section">
            Which section should Auto-suggest search?
          </label>
          <select id="allocation-suggest-section" className={styles.input} value={section} onChange={(e) => setSection(e.target.value)}>
            <option value="">All sections</option>
            {sections.map((s) => (
              <option key={s} value={s}>
                Block {s}
              </option>
            ))}
          </select>
        </div>
      )}
      {clientPartialHoldings.length > 0 && (
        <div className={styles.pickerList} style={{ marginBottom: 10, borderColor: 'var(--c-info)' }}>
          <p className={styles.noMatch} style={{ color: 'var(--c-info)', fontWeight: 700 }}>
            {lead?.name} already holds {clientPartialHoldings.length} partial plot{clientPartialHoldings.length === 1 ? '' : 's'} — worth checking before suggesting more:
          </p>
          {clientPartialHoldings.map((p) => (
            <div key={p.id} className={styles.pickerRow} style={{ cursor: 'default' }}>
              <div className={styles.pickerName}>{p.plotNumber} — Partial Plot</div>
              <div className={styles.pickerMeta}>{realAreaSqft(p) > 0 ? `${realAreaSqft(p).toLocaleString()} sq ft` : 'area not set'}</div>
            </div>
          ))}
        </div>
      )}

      <p className={`${styles.comboProgress} ${complete ? styles.comboProgressDone : ''}`}>
        {complete ? (<span className="inline-flex items-center gap-1"><Check className="size-3" aria-hidden="true" /> All 3 suggestions ready to send</span>) : `${filledCount} of 3 suggestions complete`}
      </p>

      <div className={styles.allocateActions} style={{ marginBottom: 10 }}>
        <button type="button" className={styles.cancelBtn} onClick={autoSuggestAll}>
          <Sparkles className="inline size-4" aria-hidden="true" /> Auto-fill all 3 from {section ? `Block ${section}` : 'inventory'}
        </button>
        <button type="button" className={styles.cancelBtn} onClick={() => setShowPartials((v) => !v)}>
          {showPartials ? 'Hide partial plots' : `Browse partial plots (≥ ${browseUnit} size)`}
        </button>
      </div>
      {showPartials && (
        <div className={styles.pickerList} style={{ marginTop: 0, marginBottom: 10 }}>
          <p className={styles.helpText} style={{ marginTop: 0 }}>
            Suggestion {openCombo + 1}, {browseUnit} slot — only showing Available Partial Plots at least that big
            {tooSmallCount > 0 ? ` (${tooSmallCount} smaller partial${tooSmallCount === 1 ? '' : 's'} hidden).` : '.'}
          </p>
          {availablePartials.length === 0 && <p className={styles.noMatch}>No Available Partial Plots big enough for a {browseUnit} right now.</p>}
          {availablePartials.map((p) => (
            <button key={p.id} type="button" className={styles.pickerRow} onClick={() => fillFromBrowse(p.plotNumber)}>
              <div className={styles.pickerName}>{p.plotNumber} — Partial Plot</div>
              <div className={styles.pickerMeta}>
                {realAreaSqft(p) > 0 ? `${realAreaSqft(p).toLocaleString()} sq ft · ` : ''}
                {p.price != null ? ghs(p.price) : 'price not set'}
              </div>
            </button>
          ))}
        </div>
      )}

      <div className={styles.comboList}>
        {combos.map((combo, comboIdx) => (
          <SuggestionComboCard
            key={comboIdx}
            comboIdx={comboIdx}
            combo={combo}
            units={units}
            plots={plots ?? []}
            locked={locked}
            isOpen={openCombo === comboIdx}
            onToggle={() => setOpenCombo((v) => (v === comboIdx ? -1 : comboIdx))}
            onSetSlot={(slotIdx, pn) => setSlot(comboIdx, slotIdx, pn)}
            onSplit={(slotIdx, plotId) => splitAndFill(comboIdx, slotIdx, plotId)}
            splitting={split.isPending}
            std={std}
          />
        ))}
      </div>

      {splitError && <p className={styles.errorMsg}>{splitError}</p>}
      {error && <p className={styles.errorMsg}>{error}</p>}
      <div className={styles.allocateActions}>
        <button type="button" className={styles.confirmBtn} disabled={suggest.isPending} onClick={submit}>
          {suggest.isPending ? 'Sending…' : complete ? (<span className="inline-flex items-center gap-1">Suggest all 3 <ArrowRight className="size-3" aria-hidden="true" /></span>) : (<span className="inline-flex items-center gap-1">Suggest all 3 <ArrowRight className="size-3" aria-hidden="true" /> ({filledCount}/3 ready)</span>)}
        </button>
        <button type="button" className={styles.cancelBtn} onClick={() => setFlagging(true)}>
          Flag an issue
        </button>
      </div>
    </div>
  );
}

// One of the 3 required alternative suggestions -- a complete combo (one
// plot per real unit the lead needs). Collapsible so all 3 don't have to
// be visually "crumpled together" at once (real user ask); each unit slot
// gets its own manual-entry input plus a live section/proximity picker.
function SuggestionComboCard({
  comboIdx,
  combo,
  units,
  plots,
  locked,
  isOpen,
  onToggle,
  onSetSlot,
  onSplit,
  splitting,
  std,
}: {
  comboIdx: number;
  combo: string[];
  units: PlotType[];
  plots: Plot[];
  locked: Map<string, string>;
  isOpen: boolean;
  onToggle: () => void;
  onSetSlot: (slotIdx: number, plotNumber: string) => void;
  onSplit: (slotIdx: number, plotId: string) => void;
  splitting: boolean;
  std: { fullWidthFt: number; fullLengthFt: number; halfWidthFt: number; halfLengthFt: number };
}) {
  const isComplete = combo.every((v) => v.trim());
  return (
    <div className={`${styles.comboCard} ${isComplete ? styles.comboCardComplete : ''}`}>
      <button type="button" className={styles.comboHead} onClick={onToggle}>
        <div className={styles.comboHeadLeft}>
          <span className={`${styles.comboBadge} ${isComplete ? styles.comboBadgeComplete : ''}`}>{isComplete ? <Check className="size-3" aria-hidden="true" /> : comboIdx + 1}</span>
          <div>
            <div className={styles.comboTitle}>Suggestion {comboIdx + 1}</div>
            <div className={styles.comboSummary}>{combo.some((v) => v.trim()) ? combo.filter(Boolean).join(' + ') || 'Not started' : 'Not started'}</div>
          </div>
        </div>
        <span className={`${styles.comboChevron} ${isOpen ? styles.comboChevronOpen : ''}`}>▾</span>
      </button>
      {isOpen && (
        <div className={styles.comboBody}>
          {units.map((unit, slotIdx) => (
            <SuggestionSlot
              key={slotIdx}
              unit={unit}
              value={combo[slotIdx] ?? ''}
              anchorPlotNumber={slotIdx > 0 ? combo[0] : null}
              excludePlotNumbers={combo.filter((_, si) => si !== slotIdx)}
              plots={plots}
              locked={locked}
              std={std}
              splitting={splitting}
              onChange={(pn) => onSetSlot(slotIdx, pn)}
              onSplit={(plotId) => onSplit(slotIdx, plotId)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// One real unit's own slot within a combo -- manual entry (unchanged,
// still the fastest path once staff already know a plot number) plus a
// "Find a plot" live picker. For the 2nd+ unit in a combo, the picker
// leads with the real client-preference question -- near the plot already
// picked for this combo, or a separate location -- renamed from the
// original ask into professional, self-explanatory copy.
function SuggestionSlot({
  unit,
  value,
  anchorPlotNumber,
  excludePlotNumbers,
  plots,
  locked,
  std,
  splitting,
  onChange,
  onSplit,
}: {
  unit: PlotType;
  value: string;
  anchorPlotNumber: string | null;
  // Real bug caught live: without this, a plot already picked for
  // another unit in the SAME combo (e.g. the Full Plot slot's own K27)
  // could show up again as a "split this" candidate for the Half Plot
  // slot right next to it -- the same plot can't fulfill two units in
  // one combo.
  excludePlotNumbers: string[];
  plots: Plot[];
  // Plot numbers already suggested (saved, awaiting sign-off) elsewhere,
  // mapped to which client -- see lockedPlotNumbers's own comment.
  locked: Map<string, string>;
  std: { fullWidthFt: number; fullLengthFt: number; halfWidthFt: number; halfLengthFt: number };
  splitting: boolean;
  onChange: (plotNumber: string) => void;
  onSplit: (plotId: string) => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [mode, setMode] = useState<'near' | 'anywhere'>(anchorPlotNumber ? 'near' : 'anywhere');
  const [query, setQuery] = useState('');

  function statusFor(v: string): { color: string; text: string } | null {
    const pn = v.trim();
    if (!pn) return null;
    const p = plots.find((x) => x.plotNumber.toLowerCase() === pn.toLowerCase());
    if (!p) return { color: 'var(--c-muted)', text: 'Not found in inventory — check the plot number' };
    if (p.status === 'Allocated') return { color: 'var(--c-danger)', text: `✕ Already allocated${p.clientName ? ` to ${p.clientName}` : ''}` };
    if (p.status === 'Subdivided') return { color: 'var(--c-warn)', text: `Already split — pick ${p.plotNumber}a or ${p.plotNumber}b instead` };
    if (p.status === 'Running Search') return { color: 'var(--c-warn)', text: '⚠ Running search — confirm before offering this one' };
    const lockedFor = locked.get(p.plotNumber.toLowerCase());
    if (lockedFor) return { color: 'var(--c-warn)', text: `⚠ Suggested for ${lockedFor} — awaiting Management sign-off` };
    return { color: 'var(--c-success)', text: '✓ Available' };
  }

  const st = statusFor(value);
  const candidate = plots.find((p) => p.plotNumber.toLowerCase() === value.trim().toLowerCase());
  const canSplitCandidate = !!candidate && candidate.plotType === 'Full Plot' && candidate.status === 'Available' && !candidate.parentPlotId && unit === 'Half Plot';

  const excludeIds = new Set(
    excludePlotNumbers
      .map((pn) => plots.find((p) => p.plotNumber.toLowerCase() === pn.trim().toLowerCase())?.id)
      .filter((id): id is string => !!id),
  );
  // A plot already suggested elsewhere shouldn't be offered as a fresh
  // candidate here -- see lockedPlotNumbers's own comment. It's excluded
  // from this picker's results, not from Plot Inventory's own listing,
  // which still shows it (still genuinely Available) with a "Suggested"
  // tag instead.
  for (const p of plots) if (locked.has(p.plotNumber.toLowerCase())) excludeIds.add(p.id);
  const results = mode === 'near' && anchorPlotNumber ? nearbyCandidates(plots, unit, anchorPlotNumber, excludeIds, std) : searchCandidates(plots, unit, query, excludeIds, std);

  return (
    <div className={styles.slotCard}>
      <div className={styles.slotHead}>
        <span className={styles.slotLabel}>{unit}</span>
        <button type="button" className={styles.slotFindBtn} onClick={() => setPickerOpen((v) => !v)}>
          {pickerOpen ? 'Close' : (<span className="inline-flex items-center gap-1"><Search className="size-4" aria-hidden="true" /> Find a plot</span>)}
        </button>
      </div>
      <input className={styles.input} placeholder="e.g. A12, or use Find a plot" value={value} onChange={(e) => onChange(e.target.value)} />
      {st && (
        <div className={styles.fieldHint} style={{ color: st.color }}>
          {st.text}
        </div>
      )}
      {canSplitCandidate && (
        <button type="button" className={styles.inlineLink} style={{ marginTop: 4 }} disabled={splitting} onClick={() => candidate && onSplit(candidate.id)}>
          {splitting ? 'Splitting…' : (<span className="inline-flex items-center gap-1">{`Split ${candidate?.plotNumber} into two Half Plots, use the first half`} <ArrowRight className="size-3" aria-hidden="true" /></span>)}
        </button>
      )}
      {pickerOpen && (
        <div className={styles.pickerBox}>
          {anchorPlotNumber && (
            <>
              <p className={styles.helpText} style={{ marginTop: 0 }}>
                Where should the client's {unit} be, relative to Plot {anchorPlotNumber}?
              </p>
              <div className={styles.modeChipRow}>
                <button type="button" className={`${styles.modeChip} ${mode === 'near' ? styles.modeChipOn : ''}`} onClick={() => setMode('near')}>
                  Adjacent to Plot {anchorPlotNumber}
                </button>
                <button type="button" className={`${styles.modeChip} ${mode === 'anywhere' ? styles.modeChipOn : ''}`} onClick={() => setMode('anywhere')}>
                  A separate location
                </button>
              </div>
            </>
          )}
          {mode === 'anywhere' && (
            <input
              className={styles.input}
              placeholder="Type a section (e.g. K, or K1 to narrow further)…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ marginBottom: 8 }}
            />
          )}
          <div className={styles.pickerList} style={{ marginTop: 0, maxHeight: 200 }}>
            {mode === 'anywhere' && !query.trim() && <p className={styles.noMatch}>Start typing a section above.</p>}
            {(mode === 'near' || query.trim()) && results.length === 0 && <p className={styles.noMatch}>No compatible Available plots found.</p>}
            {results.map((r) => (
              <button
                key={r.plot.id}
                type="button"
                className={styles.pickerRow}
                onClick={() => {
                  onChange(r.plot.plotNumber);
                  setPickerOpen(false);
                }}
              >
                <div className={styles.pickerName}>{r.plot.plotNumber}</div>
                <div className={styles.pickerMeta}>{r.reason}</div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function FixResubmit({ request }: { request: AllocationRequest }) {
  const resolveFlag = useResolveAllocationFlag();
  return (
    <button type="button" className={styles.confirmBtn} disabled={resolveFlag.isPending} onClick={() => resolveFlag.mutate(request.id)}>
      {resolveFlag.isPending ? 'Notifying…' : "I've fixed this — notify for re-review"}
    </button>
  );
}

// Master Spec 7.5's physical sign-off gate: Management signs a printed
// authorization form, staff photograph the signed copy and attach it here.
// Soft gate (explicit user decision, see PHASE0_INVENTORY.md #39) -- a
// photo is required before Confirm is enabled, but the AI read below is
// informational only, never a hard block, so a Groq outage can never stop
// a real allocation.
function AuthDocGate({ request, plotsForDoc, combos, upload }: {
  request: ReviewAllocationRequest; plotsForDoc: string; combos: string[][];
  upload: ReturnType<typeof useUploadAllocationAuthDoc>;
}) {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const [openError, setOpenError] = useState("");
  const analyze = useAnalyzeAllocationAuthDoc();
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadReview = useRef<string | null>(null);

  async function generatePdf() {
    let logo: string | null = null;
    try {
      logo = await loadImageAsDataUri('/trulander-logo.png');
    } catch {
      // Missing/blocked logo shouldn't stop the form from generating.
    }
    const doc = buildAllocationAuthorizationPdf(request, combos, logo, profile?.name, profile?.signatureData);
    doc.save(allocationAuthFilename(request.clientName));
  }

  function onFileChosen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) upload.mutate({ id: request.id, file, reviewId: uploadReview.current });
    e.target.value = '';
  }

  async function openPhoto() {
    if (!request.authDocPhotoPath) return;
    setOpenError("");
    const tab = window.open("about:blank", "_blank");
    if (!tab) {
      setOpenError("Allow pop-ups to view the signed authorization.");
      return;
    }
    try {
      tab.opener = null;
      const url = await getDataSource(demoMode).allocationRequests.resolveAuthDocUrl(request.authDocPhotoPath);
      if (!url || tab.closed) throw new Error();
      tab.location.href = url;
    } catch {
      tab.close();
      setOpenError("The signed authorization could not be opened. Try again.");
    }
  }

  function runAnalysis() {
    if (!request.authDocPhotoPath) return;
    analyze.mutate({ id: request.id, path: request.authDocPhotoPath, clientName: request.clientName, plotNumber: plotsForDoc });
  }

  return (
    <div className={styles.authDocBox}>
      <div className={styles.authDocRow}>
        <button type="button" className={styles.changeBtn} onClick={generatePdf}>
          Generate authorization PDF
        </button>
        <button type="button" className={styles.changeBtn} onClick={() => {
          uploadReview.current = request.authorizationReviewId ?? null;
          fileRef.current?.click();
        }} disabled={upload.isPending}>
          {upload.isPending ? 'Uploading…' : request.authDocPhotoPath ? 'Replace signed photo' : 'Attach signed photo'}
        </button>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={onFileChosen} />
        {request.authDocPhotoPath && (
          <button type="button" className={styles.changeBtn} onClick={() => void openPhoto()} disabled={upload.isPending}>
            View signed authorization
          </button>
        )}
        {request.authDocPhotoPath && (
          <button type="button" className={styles.changeBtn} onClick={runAnalysis} disabled={analyze.isPending}>
            {analyze.isPending ? 'Analyzing…' : 'Analyze with AI'}
          </button>
        )}
      </div>
      {openError && <p role="alert" className={styles.errorMsg}>{openError}</p>}
      {upload.isError && <p role="alert" className={styles.errorMsg}>
        {friendlyError(upload.error, 'The signed photo could not be saved. Try attaching it again.')}
      </p>}
      {analyze.isError && <p role="alert" className={styles.errorMsg}>
        {friendlyError(analyze.error, 'The document check is unavailable. Review the signed authorization manually.')}
      </p>}
      {!request.authDocPhotoPath && <p className={styles.errorMsg}>A photo of the signed authorization form is required before this can be confirmed.</p>}
      {request.authDocAiStatus && (
        <div
          className={`${styles.authDocBanner} ${
            request.authDocAiStatus === 'pass' ? styles.authDocBannerPass : request.authDocAiStatus === 'mismatch' ? styles.authDocBannerMismatch : styles.authDocBannerUnavailable
          }`}
        >
          {request.authDocAiStatus === 'pass' ? 'AI check passed' : request.authDocAiStatus === 'mismatch' ? 'AI flagged a possible mismatch' : 'AI check unavailable'}
          {request.authDocAiNote ? ` — ${request.authDocAiNote}` : ''}
        </div>
      )}
    </div>
  );
}

function AwaitingPanel({ request, lead, queueReady }: { request: ReviewAllocationRequest; lead: Lead | null; queueReady: boolean }) {
  const confirm = useConfirmAllocation();
  const sendBack = useSendBackAllocation();
  const [selectedCombo, setSelectedCombo] = useState<string | null>(null);
  const upload = useUploadAllocationAuthDoc();
  const [error, setError] = useState<string | null>(null);
  const [sendingBack, setSendingBack] = useState(false);
  const [reason, setReason] = useState('');

  // Phase 6 (C2.7) -- soft warning only, never a block: Management/an
  // allocator can still confirm even if the requesting agent is on
  // approved leave today, same "inform, don't block" rule Emergency
  // Leave already uses elsewhere in this app.
  const todayIso = new Date().toISOString().slice(0, 10);
  const onLeave = useIsAgentOnLeaveToday(request.agentKey, todayIso);

  const units = allocationUnitsNeeded(lead?.noPlots ?? 1);
  // Decodes both the new 3-combo format and every real row saved before
  // this feature existed -- see suggestionCombos.ts's own comment for the
  // exact backward-compatibility rules.
  const combos = decodeSuggestionCombos(request.suggestedPlots, units.length);
  const multi = units.length > 1;

  async function doConfirm(plotNumber: string) {
    if (!request.authDocPhotoPath) return;
    setError(null);
    try {
      await confirm.mutateAsync({
        id: request.id,
        plotNumber,
        note: 'Approved via signed authorization form',
        clientName: request.clientName,
        clientContact: lead?.contact,
        evidence: { reviewId: request.authorizationReviewId ?? null, photoPath: request.authDocPhotoPath },
      });
    } catch (e) {
      setError(friendlyError(e, 'Failed to confirm'));
    }
  }

  // Master Spec 7.5: "Management approves one suggestion or sends back
  // with reason." Reverts to Pending with the reason recorded on the
  // existing flag_reason field -- reopens the exact same "fix and
  // resubmit" panel staff already see for a suggestion-stage data problem.
  if (sendingBack) {
    return (
      <div className={styles.suggestForm}>
        <label className={styles.fieldLabel}>Why is this being sent back?</label>
        <textarea className={styles.input} placeholder="e.g. Client wants a corner plot, none of these three qualify" value={reason} onChange={(e) => setReason(e.target.value)} style={{ minHeight: 60 }} />
        {error && <p className={styles.errorMsg}>{error}</p>}
        <div className={styles.allocateActions} style={{ marginTop: 8 }}>
          <button
            type="button"
            className={styles.dangerBtn}
            disabled={!reason.trim() || sendBack.isPending}
            onClick={() => {
              setError(null);
              sendBack.mutateAsync({ id: request.id, reason: reason.trim() }).then(
                () => setSendingBack(false),
                (e) => setError(friendlyError(e, 'Failed to send back')),
              );
            }}
          >
            {sendBack.isPending ? 'Sending back…' : 'Send back to staff'}
          </button>
          <button type="button" className={styles.cancelBtn} onClick={() => setSendingBack(false)}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  const comboKeys = combos.map(combo => allocationSuggestionKey(
    request.suggestedPlots, units, combo, request.authorizationReviewId, request.authDocPhotoPath,
  ));
  const chosenCombo = combos.find((_, index) => comboKeys[index] === selectedCombo);
  const plotsForDoc = chosenCombo ? chosenCombo.join(', ') : combos.map((c) => c.join('+')).join(' or ');

  return (
    <div className={styles.suggestForm}>
      {onLeave.data && (
        <div className={`${styles.authDocBanner} ${styles.authDocBannerMismatch}`}>
          <AlertTriangle size={14} style={{ verticalAlign: 'text-bottom', marginRight: 4 }} />
          {request.agentName ?? request.agentKey} is on approved leave today — confirming is still allowed, but any client follow-up may need to wait or be reassigned.
        </div>
      )}
      <p className={styles.helpText}>
        {multi
          ? `This client is buying ${units.length} units. Pick which of the ${combos.length} suggested combos Management physically signed for.`
          : `Once Management has physically signed the authorization form, pick which of the ${combos.length} suggested plots they approved.`}
      </p>
      <div className={styles.comboList} style={{ marginBottom: 0 }}>
        {combos.map((combo, i) => (
          <label key={i} className={styles.optionRow} style={{ alignItems: 'flex-start' }}>
            <input type="radio" name={`al_${request.id}`} checked={selectedCombo === comboKeys[i]} onChange={() => setSelectedCombo(comboKeys[i])} style={{ marginTop: 2 }} />
            <div>
              <div style={{ fontWeight: 700 }}>Suggestion {i + 1}</div>
              <div className={styles.fieldHint} style={{ color: 'var(--c-muted)', marginTop: 2 }}>
                {combo.map((pn, si) => `${pn}${units[si] ? ` (${units[si]})` : ''}`).join(' + ')}
              </div>
            </div>
          </label>
        ))}
      </div>
      <AuthDocGate request={request} plotsForDoc={plotsForDoc} combos={combos} upload={upload} />
      {error && <p className={styles.errorMsg}>{error}</p>}
      <div className={styles.allocateActions}>
        <button
          type="button"
          className={styles.confirmBtn}
          disabled={!queueReady || !chosenCombo || !request.authDocPhotoPath || upload.isPending || upload.isError || confirm.isPending}
          onClick={() => chosenCombo && doConfirm(chosenCombo.join(','))}
        >
          {confirm.isPending ? 'Confirming…' : chosenCombo && chosenCombo.length > 1 ? `Confirm all ${chosenCombo.length} approved` : 'Confirm approved plot'}
        </button>
        <button type="button" className={styles.cancelBtn} onClick={() => setSendingBack(true)}>
          Send back
        </button>
      </div>
    </div>
  );
}

function AllocatedPanel({ request }: { request: AllocationRequest }) {
  const revert = useRevertAllocation();
  const editPlot = useEditAllocatedPlot();
  const remove = useDeleteAllocationRequest();
  const [editing, setEditing] = useState(false);
  const [newPlot, setNewPlot] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<'undo' | 'delete' | null>(null);

  if (confirming === 'undo') {
    return (
      <div className={styles.suggestForm}>
        <p className={styles.helpText}>Undo this allocation? Plot {request.plotNumber} goes back to Available and this request returns to Pending.</p>
        <div className={styles.allocateActions}>
          <button type="button" className={styles.dangerBtn} disabled={revert.isPending} onClick={() => revert.mutate(request.id)}>
            {revert.isPending ? 'Undoing…' : 'Yes, undo'}
          </button>
          <button type="button" className={styles.cancelBtn} onClick={() => setConfirming(null)}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  if (confirming === 'delete') {
    return (
      <div className={styles.suggestForm}>
        <p className={styles.helpText}>
          Delete this allocation request entirely? {request.plotNumber ? `Plot ${request.plotNumber} goes back to Available. ` : ''}This cannot be undone.
        </p>
        <div className={styles.allocateActions}>
          <button type="button" className={styles.dangerBtn} disabled={remove.isPending} onClick={() => remove.mutate(request.id)}>
            {remove.isPending ? 'Deleting…' : 'Yes, delete'}
          </button>
          <button type="button" className={styles.cancelBtn} onClick={() => setConfirming(null)}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.suggestForm}>
      <div className={styles.fieldHint}>Allocated by {request.allocatedBy}</div>
      {editing ? (
        <>
          <input className={styles.input} placeholder="New plot number" value={newPlot} onChange={(e) => setNewPlot(e.target.value)} style={{ marginTop: 8 }} />
          {error && <p className={styles.errorMsg}>{error}</p>}
          <div className={styles.allocateActions} style={{ marginTop: 8 }}>
            <button
              type="button"
              className={styles.confirmBtn}
              disabled={!newPlot.trim() || editPlot.isPending}
              onClick={() => {
                setError(null);
                editPlot.mutateAsync({ id: request.id, newPlotNumber: newPlot.trim() }).then(
                  () => setEditing(false),
                  (e) => setError(friendlyError(e, 'Failed to reassign')),
                );
              }}
            >
              {editPlot.isPending ? 'Saving…' : 'Save change'}
            </button>
            <button type="button" className={styles.cancelBtn} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className={styles.allocateActions} style={{ marginTop: 8, flexWrap: 'wrap' }}>
          <button type="button" className={styles.cancelBtn} onClick={() => setEditing(true)}>
            Edit allocated plot
          </button>
          <button type="button" className={styles.cancelBtn} onClick={() => setConfirming('undo')}>
            Undo <ArrowRight className="inline size-3" aria-hidden="true" /> Pending
          </button>
          <button type="button" className={styles.dangerBtn} onClick={() => setConfirming('delete')}>
            Delete
          </button>
        </div>
      )}
    </div>
  );
}
