"use client";

import { describePaymentStatus } from '../../payments/lib/paymentStatus';
import { usePaymentCorrectionLinks } from '../../payments/hooks/usePaymentCorrectionLinks';

import { useId, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { ArrowLeft, ArrowRight, Check, Download, Link2, Pin, User, X } from 'lucide-react';
import { useBanners } from '../../banners/hooks/useBanners';
import { useSessionStore } from '../../../auth/useSessionStore';
import { ghs, today } from '../../../shared/lib/format';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { useCanLogPayments } from '../../payments/hooks/useLogPayment';
import { requireSupabase } from '@/lib/supabase.client';
import { useDownloadReceipt, useIssueReceiptLink } from '../../payments/hooks/useReceipt';
import { usePlots, useUpdatePlot } from '../../plots/hooks/usePlots';
import { allocationHistory } from '../../allocations/lib/allocationWorkflowEvidence';
import { useAllocationRequests, useCreateAllocationRequest } from '../../allocations/hooks/useAllocationRequests';
import { isPaymentPlan, PAYMENT_PLANS, type Lead, type Payment } from '../../../types/domain';
import { isCatalogSalesPlotType } from '../../../shared/lib/plotSizeCatalog';
import { calculateCatalogSalesTerms } from '../../quotation/lib/catalogSalesTerms';
import { computeAllocationEligibility, computeDepositStatus, computeMonthlySchedule, previewGrandTotal, qtyOfType } from '../lib/pipelineLogic';
import { formatPipelineAmount } from '../lib/pipelineOverviewPresentation';
import { clientEditPatch, startClientEdit, type ClientEdit } from '../lib/clientEdit';
import { friendlyError } from '../../../shared/lib/friendlyError';
import { StageBadge } from '../components/StageBadge';
import { PartialPlotAdder } from '../components/PartialPlotAdder';
import { useActivityForLead, useAssignLead, useAuditForLead, useCanViewDocStage, useComplaintsForLead, useCostAttributionsForLead, useDeleteLead, useEnquiriesForLead, useLead, useLogActivity, useSiteVisitsForLead, useUpdateLead, useUpdateLeadDocStage } from '../hooks/useLead';
import { usePayments } from '../hooks/usePayments';
import { useFollowUpDraft } from '../hooks/useFollowUpDraft';
import { useStaffDirectory } from '../../memos/hooks/useMemos';
import { LogCallDialog } from '../../company-leads/components/LogCallDialog';
import { CallTimingSummary } from '../../../shared/ui/CallTimingSummary';
import { useNotes, useNotesForLead, useSaveNote, type Note } from '@/app/(main)/dashboard/notes/_components/use-notes';
import { LeadConversationTimeline } from '../components/LeadConversationTimeline';
import { SiteVisitRouteLink } from '../../site-visits/components/SiteVisitRouteLink';
import styles from './PipelineDetailScreen.module.css';

const PRIORITIES = ['High', 'Medium', 'Low'] as const;
// Same canonical v1 LEAD_SOURCES list as AddLeadScreen (index.html:6282) --
// this edit form only lacked a dropdown because it was gap-filled ad hoc
// (see the section comment below); the Banner area/banner sub-picker
// AddLeadScreen shows for source==='Banner' is intentionally not
// duplicated here yet since bannerId isn't in LeadUpdate/writable on an
// existing lead -- wire that once Banner Tracking is ported in.
const LEAD_SOURCES = ['Banner', 'Referral', 'Facebook', 'Instagram', 'TikTok', 'Google', 'Website', 'Radio', 'TV', 'Other'] as const;

const DOC_STAGES = [
  { key: 'allocation', label: 'Allocation' },
  { key: 'picking', label: 'Picking' },
  { key: 'site_plan', label: 'Preparation of site plan' },
  { key: 'indentures', label: 'Preparation of indentures' },
  { key: 'court_stamping', label: 'Ready for court stamping' },
  { key: 'ready_pickup', label: 'Documents ready for pickup' },
];


function initialsOf(name: string): string {
  return name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
}

// Full port of formUpdate()'s accordion (index.html:14285-14410) -- client
// info, plot & pricing (with live recalc via computeLeadQuotationTotals),
// deposit & installment schedule, follow-up fields, documentation stage,
// payment history + log payment (already shipped), and a danger zone that
// vacates any allocated plot on a refund/opt-out delete. Contract-of-sale
// is deliberately not duplicated here -- it already has its own full
// screen (features/contracts), this would just be a redundant shortcut.
// The month-by-month payment-schedule sub-screen and per-payment edit/
// delete are deliberately deferred -- separable, lower-frequency pieces,
// same scoping discipline used throughout this session's other gap fixes.
export function PipelineDetailScreen() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  // Real bug the user caught live: Master Pipeline (PipelineListScreen in
  // its company-wide mode) drills into this same shared detail screen,
  // but every close/back/delete-redirect here was hardcoded back to the
  // agent-scoped /dashboard/pipeline list -- which for a manager shows few
  // or no real leads. A manager who got here from Master Pipeline needs
  // Close/Back to return there, not strand them on an empty list. Now
  // route-derived (three real entry points share this one detail screen:
  // My Pipeline, Master Pipeline, Company Leads) rather than just
  // role-derived -- a manager can open a lead from any of the three, and
  // a non-manager with Company Leads access (elias/emmanuel/elizabeth)
  // needs Company Leads' own path back too, which the old role-only
  // logic could never produce.
  // Path-mapping adjustment (not a logic change): this shell has one
  // unified /dashboard/pipeline route for both My/Master Pipeline (real
  // RLS scopes it per role, no separate /dashboard/pipeline path exists
  // here) -- the real two-way branch (Company Leads vs Pipeline) is
  // unchanged.
  const backTo = location.pathname.startsWith('/dashboard/company-leads') ? '/dashboard/company-leads' : '/dashboard/pipeline';
  const { data: lead, isLoading, isFetching, isError, isFetchedAfterMount, refetch } = useLead(id ?? '', backTo === '/dashboard/company-leads' ? 'company' : 'pipeline');
  const ledger = usePayments(isFetchedAfterMount && !isError ? lead?.id ?? '' : '');
  const { data: config } = useConfig();

  if (isLoading || (!isFetchedAfterMount && isFetching)) return <div className={styles.wrap}>Loading…</div>;
  if (isError) return <div className={styles.wrap} role="alert">Could not load this client. <button type="button" onClick={() => { void refetch(); }}>Retry</button></div>;
  if (!lead) return <div className={styles.wrap}>Lead not found.</div>;

  const balance = Math.max(lead.grandTotal - lead.amtPaid, 0);
  const ledgerVerified = ledger.isSuccess && !ledger.isPaused;
  const leadPayments = (ledger.data ?? []).filter((p) => p.leadId === lead.id).sort((a, b) => b.date.localeCompare(a.date));
  const initials = initialsOf(lead.name);

  const pctCollected = lead.grandTotal > 0 ? Math.min(100, Math.round((lead.amtPaid / lead.grandTotal) * 100)) : 0;

  // Premium UI Rebuild spec, Section 6.C/13: "Use a drawer/detail panel
  // for lead inspection on desktop... Details: Side drawer" (vs. mobile's
  // own "Bottom sheet/full-screen"). Route/component are unchanged (no
  // renamed URLs, no restructured data fetching) -- only the desktop
  // presentation differs: a fixed right-anchored panel, non-modal (see
  // the CSS file's own comment for why there's no dimming backdrop) --
  // the list stays visible and usable to its left, closed via the
  // explicit button below rather than a click-outside backdrop. Below
  // 1024px, drawerBackdrop/drawerPanel are inert wrappers (see their own
  // CSS) -- this renders byte-for-byte the same as before.
  return (
    <div className={styles.drawerBackdrop}>
      <div className={styles.drawerPanel}>
        <button type="button" className={styles.closeDrawerBtn} onClick={() => navigate(backTo)} aria-label="Close" title="Close">
          <X className="size-4" aria-hidden="true" />
        </button>
        <div className={styles.wrap}>
          <div className={styles.head}>
        <div className={styles.avatar}>{initials}</div>
        <div>
          <div className={styles.eyebrow}>Updating</div>
          <h1 className={styles.name}>{lead.name}</h1>
          <p className={styles.meta}>
            {lead.contact} · {lead.plotType}
            {qtyOfType(lead.plotType, lead.noPlots) > 1 ? ` ×${qtyOfType(lead.plotType, lead.noPlots)}` : ''} · <StageBadge stage={lead.stage} />
          </p>
        </div>
      </div>

      <div className={styles.balanceCard}>
        <div className={styles.balanceTop}>
          <div>
            <div className={styles.balanceLabel}>Balance remaining</div>
            <div className={styles.balanceValue}>{ghs(balance)}</div>
          </div>
          <div className={styles.balancePct}>{pctCollected}%</div>
        </div>
        <div className={styles.balanceTrack}>
          <div className={styles.balanceFill} style={{ width: `${pctCollected}%` }} />
        </div>
        <div className={styles.balanceFootRow}>
          <div>
            <div className={styles.balanceFootVal}>{ghs(lead.grandTotal)}</div>
            <div className={styles.balanceFootLbl}>Pipeline value</div>
          </div>
          <div>
            <div className={styles.balanceFootVal}>{ghs(lead.amtPaid)}</div>
            <div className={styles.balanceFootLbl}>Collected</div>
          </div>
        </div>
      </div>

      <div id="lead-client-section">
        <ClientSection key={lead.id} lead={lead} verifying={isFetching} verificationFailed={isError} retry={() => { void refetch(); }} />
      </div>
      <LeadDetailsSection lead={lead} />
      {config && <PlotPricingSection lead={lead} config={config} />}
      {config && ledgerVerified && <DepositScheduleSection lead={lead} config={config} payments={leadPayments} />}
      {config && <AllocationEligibilitySection lead={lead} config={config} />}
      <div id="lead-followup-section">
        <FollowUpSection lead={lead} />
      </div>

      {ledgerVerified ? <PaymentHistorySection lead={lead} payments={leadPayments} />
        : ledger.isError || ledger.isPaused
          ? <div className={styles.section} role="alert">Could not load payments. <button type="button" disabled={ledger.isFetching} onClick={() => void ledger.refetch()}>Retry payments</button></div>
          : <p role="status">Loading payments…</p>}

      <SiteVisitsSection lead={lead} />
      <ActivitySection lead={lead} />
      <ComplaintsSection lead={lead} />
      <EnquiriesSection lead={lead} />
      <LeadConversationTimeline leads={[{ id: lead.id, label: lead.name }]} legacyNotes={lead.notes} />
      <NotesSection lead={lead} />
      {ledgerVerified && <AuditTrailSection leadId={lead.id} paymentIds={leadPayments.map((p) => p.id)} />}

      <DocumentationSection lead={lead} />
      <DangerZoneSection lead={lead} onDeleted={() => navigate(backTo)} />

          <button type="button" className={styles.backBtn} onClick={() => navigate(backTo)}>
            <ArrowLeft className="size-4" aria-hidden="true" /> Back
          </button>
        </div>
        <ScrollHelper />
      </div>
    </div>
  );
}

// Real user ask: "put a floating scroll button around the client details
// and next action area of the my pipeline app so that we can be able to
// reach it regardless of where we are on the screen without it blocking
// the words." This is a genuinely long single-scroll page (12+ stacked
// sections -- Client through Danger Zone) with no in-page navigation at
// all before this; Client and Follow-up (the real "Next Action" section)
// are the two the user actually asked for. A small floating pill, not a
// bar or panel, so it never sits on top of readable text -- and it's
// shared by both Pipeline and Company Leads for free, since both route
// through this exact same detail screen (see router.tsx's own comment).
function ScrollHelper() {
  function jumpTo(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  return (
    <div className={styles.scrollHelper}>
      <button type="button" className={styles.scrollHelperBtn} onClick={() => jumpTo('lead-client-section')} title="Jump to client details">
        <User className="size-4" aria-hidden="true" />
      </button>
      <button type="button" className={styles.scrollHelperBtn} onClick={() => jumpTo('lead-followup-section')} title="Jump to next action">
        <Pin className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}

export function ClientSection({
  lead, verifying, verificationFailed, retry,
}: {
  lead: Lead;
  verifying: boolean;
  verificationFailed: boolean;
  retry: () => void;
}) {
  const update = useUpdateLead();
  const demoMode = useSessionStore((state) => state.demoMode);
  const controlId = useId();
  const [draft, setDraft] = useState<ClientEdit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const unavailable = verifying || verificationFailed || (!demoMode && lead.version == null);
  const changedElsewhere = draft != null && draft.version !== lead.version;
  const status = verificationFailed
    ? 'Could not verify the latest client details.'
    : verifying
      ? 'Checking the latest client details…'
      : unavailable
        ? 'Client details are not ready to edit.'
        : null;

  const toggleOptOut = (next: boolean) => {
    if (unavailable || update.isPending || next === (lead.smsOptOut ?? false)) return;
    setError(null);
    void update.mutateAsync({ id: lead.id, patch: { smsOptOut: next, expectedVersion: lead.version ?? undefined } }).catch((e) => {
      setError(friendlyError(e, 'Failed to save'));
      retry();
    });
  };

  const save = () => {
    if (!draft || unavailable || changedElsewhere || update.isPending || !draft.name.trim()) return;
    const patch = clientEditPatch(draft);
    setError(null);
    if (!patch) {
      setDraft(null);
      return;
    }
    void update.mutateAsync({ id: lead.id, patch }).then(
      () => setDraft(null),
      (e) => {
        setError(friendlyError(e, 'Failed to save'));
        retry();
      },
    );
  };

  return (
    <div className={styles.section}>
      <div className={styles.sectionHeadRow}>
        <h2 className={styles.sectionTitle}>Client</h2>
        {!draft && (
          <button type="button" className={styles.editLink} disabled={unavailable || update.isPending} onClick={() => {
            if (unavailable) return;
            setError(null);
            setDraft(startClientEdit(lead));
          }}>
            Edit
          </button>
        )}
      </div>
      {!draft ? (
        <>
          <div className={styles.readRow}>
            <span className={styles.readLabel}>Name</span>
            <span>{lead.name}</span>
          </div>
          <div className={styles.readRow}>
            <span className={styles.readLabel}>Contact</span>
            <span>{lead.contact || '—'}</span>
          </div>
          <label className={styles.readRow} style={{ cursor: 'pointer' }}>
            <span className={styles.readLabel}>Do not send automated SMS</span>
            <input type="checkbox" checked={lead.smsOptOut ?? false} disabled={unavailable || update.isPending} onChange={(e) => toggleOptOut(e.target.checked)} />
          </label>
        </>
      ) : (
        <>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={controlId + '-name'}>Full name</label>
            <input id={controlId + '-name'} className={styles.input} value={draft.name} disabled={update.isPending} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={controlId + '-contact'}>Contact</label>
            <input id={controlId + '-contact'} className={styles.input} value={draft.contact} disabled={update.isPending} onChange={(e) => setDraft({ ...draft, contact: e.target.value })} />
          </div>
          {changedElsewhere && <p className={styles.errorMsg} role="alert">This client changed while you were editing. Your draft is still here. Copy your changes, then cancel and reopen Edit to review the latest details.</p>}
          <div className={styles.actionsRow}>
            <button type="button" className={styles.cancelBtn} disabled={update.isPending} onClick={() => { setDraft(null); setError(null); }}>
              Cancel
            </button>
            <button type="button" className={styles.btn} style={{ flex: 1 }} disabled={unavailable || changedElsewhere || update.isPending || !draft.name.trim()} onClick={save}>
              {update.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
        </>
      )}
      {status && <p role="status" className={styles.emptyMsg}>{status}</p>}
      {!verifying && (verificationFailed || (!demoMode && lead.version == null)) && (
        <button type="button" className={styles.editLink} onClick={retry}>Retry</button>
      )}
      {error && <p className={styles.errorMsg} role="alert">{error}</p>}
    </div>
  );
}

// docs/plans/29-company-leads-full-system-blueprint.md Section 7.5/7.6 --
// extracted verbatim out of the main screen component (previously inline
// JSX there) so the new Company-Leads-specific layered client page
// (CompanyLeadClientScreen.tsx) can reuse this exact real payment-history
// + log-payment + receipt-download/share UI as its own "Payment History"
// tab, instead of duplicating real receipt-token logic a second time.
// Pure extraction -- no behavior change for Master Pipeline, which keeps
// rendering this from the same spot it always has. Icons swapped from
// emoji to lucide-react as part of this move.
export function PaymentHistorySection({ lead, payments }: { lead: Lead; payments: Payment[] }) {
  const session = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const { data: correctionLinks } = usePaymentCorrectionLinks(
    !demoMode && session?.role === 'manager' ? session.key : undefined,
    payments.map((payment) => payment.id),
  );
  const canLog = useCanLogPayments();
  const downloadReceipt = useDownloadReceipt();
  const issueLink = useIssueReceiptLink();
  const [copiedId, setCopiedId] = useState<string | null>(null);

  async function shareReceipt(payment: Payment) {
    const link = await issueLink.mutateAsync({ payment, lead });
    await navigator.clipboard.writeText(link).catch(() => {});
    setCopiedId(payment.id);
    setTimeout(() => setCopiedId((cur) => (cur === payment.id ? null : cur)), 2500);
  }

  return (
    <>
      {canLog && (
        <div className={styles.section}>
          <p className={styles.hint}>Record the payment date, amount and client's original bank or mobile-money proof in Accounting. Management verifies it before issuing the company receipt.</p>
          <a className={styles.btn} href="/dashboard/finance?tab=payments&action=log-payment">Open payment entry</a>
        </div>
      )}

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>Payment history</h2>
        <div className={styles.history}>
          {payments.length === 0 && <p className={styles.emptyMsg}>No individual payments logged yet — only a starting total.</p>}
          {payments.map((p) => {
            const { status, label, isApproved } = describePaymentStatus(p.status);
            return (
              <div className={styles.historyRow} key={p.id}>
                <div className={styles.historyMain}>
                  <div className={styles.historyDate}>{p.date}</div>
                  <span className={`${styles.statusPill} ${styles[`status_${status}`]}`}>{label}</span>
                  {status === 'voided' && p.voidReason && <p className={styles.readLabel}>Void reason: {p.voidReason}</p>}
                  {correctionLinks?.get(p.id) && <p className={styles.readLabel}>{correctionLinks.get(p.id)}</p>}
                </div>
                <div className={styles.historyRight}>
                  {isApproved && (
                    <button type="button" className={styles.receiptBtn} onClick={() => downloadReceipt.mutate({ payment: p, lead })} disabled={downloadReceipt.isPending} title="Download receipt">
                      <Download className="size-3.5" aria-hidden="true" />
                    </button>
                  )}
                  {!!p.receiptProofPath && (
                    <button type="button" className={styles.receiptBtn}
                      onClick={async () => {
                        const proofTab = window.open('about:blank', '_blank');
                        if (!proofTab) return;
                        proofTab.opener = null;
                        const { data, error } = await requireSupabase().storage
                          .from('payment-proofs').createSignedUrl(p.receiptProofPath!, 120);
                        if (error || !data?.signedUrl) { proofTab.close(); return; }
                        proofTab.location.href = data.signedUrl;
                      }}
                      title="Open the client's original bank or mobile-money proof">
                      Client proof
                    </button>
                  )}
                  {isApproved && (
                    <button
                      type="button"
                      className={styles.receiptBtn}
                      onClick={() => shareReceipt(p)}
                      disabled={issueLink.isPending}
                      title="Copy a link the client can open to view their receipt"
                    >
                      {copiedId === p.id ? <Check className="size-3.5" aria-hidden="true" /> : <Link2 className="size-3.5" aria-hidden="true" />}
                    </button>
                  )}
                  <span className={`${styles.historyAmt} ${!isApproved ? styles.historyAmtMuted : ''}`}>{isApproved ? '+' : ''}{'GHS ' + formatPipelineAmount(p.amount)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

// Master Spec Section 4's lead-record gap: source/priority/assigned-staff
// are real columns (Lead.leadSource/priority/agent) with no UI anywhere
// before now -- confirmed by grep, not assumed.
export function LeadDetailsSection({ lead }: { lead: Lead }) {
  const profile = useSessionStore((s) => s.profile);
  const update = useUpdateLead();
  const assignLead = useAssignLead();
  const { data: staff } = useStaffDirectory();
  const { data: banners } = useBanners();
  const [editing, setEditing] = useState(false);
  const [source, setSource] = useState(lead.leadSource ?? '');
  const [priority, setPriority] = useState(lead.priority ?? '');
  const [address, setAddress] = useState(lead.address ?? '');
  const [reassigning, setReassigning] = useState(false);
  const [assignTo, setAssignTo] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Real gap the user caught: this section could change Source to
  // "Banner" but never showed AddLeadScreen's own Area/Banner sub-picker,
  // so it was impossible to actually peg an existing lead to a real
  // banner row end-to-end with Banner Tracking. Pre-filled from the
  // lead's current bannerId (if it already has one) so re-opening Edit
  // doesn't lose the existing pick.
  const currentBanner = banners?.find((b) => b.id === lead.bannerId);
  const [bannerArea, setBannerArea] = useState(currentBanner?.area ?? '');
  const [bannerId, setBannerId] = useState(lead.bannerId ?? '');
  const bannerAreas = useMemo(() => Array.from(new Set((banners ?? []).map((b) => b.area))).sort(), [banners]);
  const bannersInArea = useMemo(() => (banners ?? []).filter((b) => b.area === bannerArea), [banners, bannerArea]);

  const staffName = lead.agent === 'company' ? 'Company Leads (unassigned)' : staff?.find((s) => s.key === lead.agent)?.name ?? lead.agent;
  const isManager = profile?.role === 'manager';

  if (!editing) {
    return (
      <div className={styles.section}>
        <div className={styles.sectionHeadRow}>
          <h2 className={styles.sectionTitle}>Lead details</h2>
          <button type="button" className={styles.editLink} onClick={() => setEditing(true)}>
            Edit
          </button>
        </div>
        <div className={styles.readRow}>
          <span className={styles.readLabel}>Source</span>
          <span>{lead.leadSource || '—'}</span>
        </div>
        <div className={styles.readRow}>
          <span className={styles.readLabel}>Priority</span>
          <span>{lead.priority || '—'}</span>
        </div>
        <div className={styles.readRow}>
          <span className={styles.readLabel}>Address</span>
          <span>{lead.address || '—'}</span>
        </div>
        <div className={styles.readRow}>
          <span className={styles.readLabel}>Assigned to</span>
          <span>{staffName}</span>
        </div>
        {isManager && !reassigning && (
          <button type="button" className={styles.editLink} onClick={() => setReassigning(true)}>
            Reassign
          </button>
        )}
        {isManager && reassigning && (
          <div className={styles.actionsRow}>
            <select className={styles.input} value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
              <option value="">Select staff…</option>
              {(staff ?? []).map((s) => (
                <option key={s.key} value={s.key}>
                  {s.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={styles.btn}
              style={{ flex: 1 }}
              disabled={!assignTo || assignLead.isPending}
              onClick={() => assignLead.mutateAsync({ id: lead.id, agentKey: assignTo }).then(() => setReassigning(false))}
            >
              {assignLead.isPending ? 'Reassigning…' : 'Confirm'}
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={styles.section}>
      <h2 className={styles.sectionTitle}>Lead details</h2>
      <div className={styles.field}>
        <label className={styles.label}>Source</label>
        <select
          className={styles.input}
          value={source}
          onChange={(e) => {
            setSource(e.target.value);
            if (e.target.value !== 'Banner') {
              setBannerArea('');
              setBannerId('');
            }
          }}
        >
          <option value="">Where did they hear about us?</option>
          {LEAD_SOURCES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>
      {source === 'Banner' && (
        <div className={styles.grid2}>
          <div className={styles.field}>
            <label className={styles.label}>Area</label>
            <select
              className={styles.input}
              value={bannerArea}
              onChange={(e) => {
                setBannerArea(e.target.value);
                setBannerId('');
              }}
            >
              <option value="">Select an area…</option>
              {bannerAreas.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label className={styles.label}>Banner</label>
            <select className={styles.input} value={bannerId} onChange={(e) => setBannerId(e.target.value)} disabled={!bannerArea}>
              <option value="">{bannerArea ? (bannersInArea.length ? 'Select a banner…' : 'No banners in this area yet') : 'Select an area first…'}</option>
              {bannersInArea.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <p className={styles.helpText}>This lead will count toward this banner's totals in Banner Tracking.</p>
          </div>
        </div>
      )}
      <div className={styles.field}>
        <label className={styles.label}>Priority</label>
        <select className={styles.input} value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option value="">Not set</option>
          {PRIORITIES.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
      </div>
      <div className={styles.field}>
        <label className={styles.label}>Address</label>
        <input className={styles.input} placeholder="Client's physical address" value={address} onChange={(e) => setAddress(e.target.value)} />
      </div>
      {error && <p className={styles.errorMsg}>{error}</p>}
      <div className={styles.actionsRow}>
        <button type="button" className={styles.cancelBtn} onClick={() => setEditing(false)}>
          Cancel
        </button>
        <button
          type="button"
          className={styles.btn}
          style={{ flex: 1 }}
          disabled={update.isPending}
          onClick={() => {
            setError(null);
            update
              .mutateAsync({
                id: lead.id,
                patch: {
                  leadSource: source.trim() || undefined,
                  bannerId: source === 'Banner' ? bannerId || undefined : null,
                  priority: priority || undefined,
                  address: address.trim() || undefined,
                  expectedVersion: lead.version ?? undefined,
                },
              })
              .then(
              () => setEditing(false),
              (e) => setError(friendlyError(e, 'Failed to save')),
            );
          }}
        >
          {update.isPending ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}

export function PlotPricingSection({ lead, config }: { lead: Lead; config: NonNullable<ReturnType<typeof useConfig>['data']> }) {
  const update = useUpdateLead();
  const [editing, setEditing] = useState(false);
  const [plotType, setPlotType] = useState(lead.plotType);
  const [noPlots, setNoPlots] = useState(String(lead.noPlots));
  // Only re-defaults No. of plots (0.5 for Half, 1 for Full -- a
  // full-plot-equivalent count, see previewGrandTotal's own comment) when
  // the staff member actually changes the Plot type dropdown themselves
  // during this edit -- the initial value above must stay exactly what
  // the lead already has, not get silently overwritten on open.
  const [noPlotsManuallyEdited, setNoPlotsManuallyEdited] = useState(false);
  const [unitPrice, setUnitPrice] = useState(String(lead.unitPrice));
  const [discount, setDiscount] = useState(lead.discount != null ? String(lead.discount) : '');
  const [paymentPlan, setPaymentPlan] = useState<Lead['paymentPlan'] | ''>(isPaymentPlan(lead.paymentPlan) ? lead.paymentPlan : '');
  const [confirmedTerms, setConfirmedTerms] = useState(false);
  const catalog = isCatalogSalesPlotType(lead.plotType);
  const [extendedCharge, setExtendedCharge] = useState(lead.netTotal == null ? '' : String(Math.round((lead.grandTotal - lead.netTotal) * 100) / 100));
  const [error, setError] = useState<string | null>(null);

  const preview = paymentPlan
    ? catalog ? calculateCatalogSalesTerms({ plotType, quantity: Number(noPlots), unitPrice: Number(unitPrice), discount: Number(discount || 0), paymentPlan, extendedCharge })
    : previewGrandTotal(config, plotType, Number(noPlots) || 1, Number(unitPrice) || 0, discount === '' ? null : Number(discount), paymentPlan)
    : null;

  if (!editing) {
    return (
      <div className={styles.section}>
        <div className={styles.sectionHeadRow}>
          <h2 className={styles.sectionTitle}>Plot &amp; pricing</h2>
          <button type="button" className={styles.editLink} onClick={() => setEditing(true)}>
            Edit
          </button>
        </div>
        <div className={styles.readRow}>
          <span className={styles.readLabel}>Plot type</span>
          <span>
            {lead.plotType} ×{qtyOfType(lead.plotType, lead.noPlots)}
          </span>
        </div>
        <div className={styles.readRow}>
          <span className={styles.readLabel}>Unit price</span>
          <span>{ghs(lead.unitPrice)}</span>
        </div>
        <div className={styles.readRow}>
          <span className={styles.readLabel}>Discount</span>
          <span>{ghs(lead.discount ?? 0)}</span>
        </div>
        <div className={styles.readRow}>
          <span className={styles.readLabel}>Payment plan</span>
          <span>{isPaymentPlan(lead.paymentPlan) ? lead.paymentPlan : 'Unverified — review signed terms'}</span>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.section}>
      <h2 className={styles.sectionTitle}>Plot &amp; pricing</h2>
      <div className={styles.grid2}>
        <div className={styles.field}>
          <label className={styles.label}>Plot type</label>
          <select
            className={styles.input}
            disabled={catalog}
            value={plotType}
            onChange={(e) => {
              const next = e.target.value as Lead['plotType'];
              setPlotType(next);
              if (!noPlotsManuallyEdited) setNoPlots(next === 'Half Plot' ? '0.5' : '1');
            }}
          >
            <option>Full Plot</option>
            <option>Half Plot</option>
            {catalog && <option>{lead.plotType}</option>}
          </select>
        </div>
        <div className={styles.field}>
          <label className={styles.label}>No. of plots</label>
          <input
            className={styles.input}
            type="number"
            step={catalog ? 1 : 0.5}
            min={catalog ? 1 : 0.5}
            readOnly={catalog}
            value={noPlots}
            onChange={(e) => {
              setNoPlotsManuallyEdited(true);
              setNoPlots(e.target.value);
            }}
          />
        </div>
      </div>
      {catalog && <p className={styles.helpText}>Size, quantity and estate stay with this deal. Use a new deal for different land.</p>}
      {!isCatalogSalesPlotType(plotType) && <PartialPlotAdder
        config={config}
        plotType={plotType}
        onAdd={(eq) => {
          setNoPlotsManuallyEdited(true);
          setNoPlots(String(Math.round((Number(noPlots || 0) + eq) * 100) / 100));
        }}
      />}
      {catalog && paymentPlan && paymentPlan !== 'Full Payment' && <label className={styles.field}>
        Agreed extended payment charge (GHS)
        <input className={styles.input} inputMode="decimal" value={extendedCharge} onChange={e => setExtendedCharge(e.target.value)} />
      </label>}
      <div className={styles.grid2}>
        <div className={styles.field}>
          <label className={styles.label}>Unit price (GHS)</label>
          <input className={styles.input} type="number" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} />
        </div>
        <div className={styles.field}>
          <label className={styles.label}>Discount (GHS)</label>
          <input className={styles.input} type="number" value={discount} onChange={(e) => setDiscount(e.target.value)} />
        </div>
      </div>
      <div className={styles.field}>
        <label className={styles.label}>Payment plan</label>
        <select className={styles.input} value={paymentPlan} onChange={(e) => setPaymentPlan(e.target.value as Lead['paymentPlan'])}>
          <option value="" disabled>Choose the plan in the signed agreement</option>
          {PAYMENT_PLANS.map((plan) => <option key={plan} value={plan}>{plan}</option>)}
        </select>
        {!isPaymentPlan(lead.paymentPlan) && <p className={styles.helpText}>The saved plan is unverified. Check the signed quotation or contract before choosing a plan. Saving a new plan may change the recorded total and payment schedule.</p>}
      </div>
      {preview && <div className={styles.calcBox}>
        <div>
          <div className={styles.calcLabel}>Net total</div>
          <div className={styles.calcValue}>{ghs(preview.net)}</div>
        </div>
        {preview.interest > 0 && (
          <div>
            <div className={styles.calcLabel}>+ Interest</div>
            <div className={styles.calcValue}>{ghs(preview.interest)}</div>
          </div>
        )}
        <div>
          <div className={styles.calcLabel}>Grand total</div>
          <div className={styles.calcValue}>{ghs(preview.grand)}</div>
        </div>
        <div>
          <div className={styles.calcLabel}>New balance</div>
          <div className={styles.calcValue}>{ghs(Math.max(preview.grand - lead.amtPaid, 0))}</div>
        </div>
      </div>}
      {!isPaymentPlan(lead.paymentPlan) && <label className={styles.helpText}>
        <input type="checkbox" checked={confirmedTerms} onChange={(event) => setConfirmedTerms(event.target.checked)} />{' '}
        I checked the signed terms and the new total above.
      </label>}
      {error && <p className={styles.errorMsg}>{error}</p>}
      <div className={styles.actionsRow}>
        <button type="button" className={styles.cancelBtn} onClick={() => setEditing(false)}>
          Cancel
        </button>
        <button
          type="button"
          className={styles.btn}
          style={{ flex: 1 }}
          disabled={update.isPending}
          onClick={() => {
            setError(null);
            if (catalog && (!preview || preview.grand < lead.amtPaid || (lead.depositTarget ?? 0) > preview.grand)) {
              setError('Check the agreed terms. The total must cover money already paid and any saved deposit target.');
              return;
            }
            if (!paymentPlan || !preview) {
              setError('Choose the payment plan confirmed by the signed quotation or contract.');
              return;
            }
            if (!isPaymentPlan(lead.paymentPlan) && !confirmedTerms) {
              setError('Confirm the signed terms and new total before saving.');
              return;
            }
            const grandTotal = preview.grand;
            update
              .mutateAsync({
                id: lead.id,
                patch: {
                  plotType,
                  noPlots: Number(noPlots) || 1,
                  unitPrice: Number(unitPrice) || 0,
                  discount: catalog ? preview.disc : discount === '' ? undefined : Number(discount),
                  paymentPlan,
                  netTotal: preview.net,
                  grandTotal,
                  expectedVersion: lead.version ?? undefined,
                },
              })
              .then(
                () => setEditing(false),
                (e) => setError(friendlyError(e, 'Failed to save')),
              );
          }}
        >
          {update.isPending ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}

export function DepositScheduleSection({ lead, config, payments }: { lead: Lead; config: NonNullable<ReturnType<typeof useConfig>['data']>; payments: Payment[] }) {
  const update = useUpdateLead();
  const [editingTarget, setEditingTarget] = useState(false);
  const [target, setTarget] = useState('');

  const onPlan = lead.paymentPlan !== 'Full Payment';
  if (!onPlan) return null;

  const dep = computeDepositStatus(config, lead, payments);
  const sched = computeMonthlySchedule(config, lead, payments);

  return (
    <div className={styles.section}>
      <h2 className={styles.sectionTitle}>Deposit &amp; schedule</h2>
      {!dep.complete ? (
        <>
          <div className={styles.calcBox}>
            <div>
              <div className={styles.calcLabel}>Deposit paid</div>
              <div className={styles.calcValue}>
                {'GHS ' + formatPipelineAmount(dep.paid)} <span className={styles.readLabel}>of {'GHS ' + formatPipelineAmount(dep.target)}</span>
              </div>
            </div>
            <div>
              <div className={styles.calcLabel}>Remaining</div>
              <div className={styles.calcValue}>{'GHS ' + formatPipelineAmount(dep.remaining)}</div>
            </div>
          </div>
          {!editingTarget ? (
            <button type="button" className={styles.editLink} onClick={() => { setTarget(String(dep.target)); setEditingTarget(true); }}>
              Edit deposit target
            </button>
          ) : (
            <div className={styles.actionsRow} style={{ marginTop: 8 }}>
              <input className={styles.input} type="number" value={target} onChange={(e) => setTarget(e.target.value)} style={{ flex: 1 }} />
              <button
                type="button"
                className={styles.btn}
                disabled={update.isPending}
                onClick={() => update.mutateAsync({ id: lead.id, patch: { depositTarget: Number(target) || 0 } }).then(() => setEditingTarget(false))}
              >
                Save
              </button>
            </div>
          )}
        </>
      ) : sched ? (
        <>
          <div className={styles.calcBox}>
            <div>
              <div className={styles.calcLabel}>This month&apos;s installment</div>
              <div className={styles.calcValue}>{'GHS ' + formatPipelineAmount(sched.expectedThisMonth)}</div>
            </div>
            <div>
              <div className={styles.calcLabel}>Month</div>
              <div className={styles.calcValue}>
                {sched.monthsElapsed} of {sched.planMonths}
              </div>
            </div>
          </div>
          <p className={styles.helpText}>
            {'GHS ' + formatPipelineAmount(sched.monthlyInstallment)}/mo · due {sched.nextDueDate}
            {sched.arrears > 0 && <span className={styles.warnText}> · {'GHS ' + formatPipelineAmount(sched.arrears)} overdue from earlier months</span>}
          </p>
        </>
      ) : (
        <p className={styles.helpText}>Deposit cleared — installment schedule not yet available.</p>
      )}
    </div>
  );
}

export function AllocationEligibilitySection({ lead, config }: { lead: Lead; config: NonNullable<ReturnType<typeof useConfig>['data']> }) {
  const navigate = useNavigate();
  const requests = useAllocationRequests(lead.id);
  const create = useCreateAllocationRequest();
  const [error, setError] = useState<string | null>(null);

  const deferred = isCatalogSalesPlotType(lead.plotType);
  const eligibility = computeAllocationEligibility(config, lead);
  const history = allocationHistory(requests.data ?? []);
  const existing = history.allocated[0] ?? history.open[0] ?? history.active[0];
  const ready = requests.isSuccess && !requests.isFetching && !requests.isPaused;

  async function request() {
    if (deferred || !ready || existing || !eligibility.complete || create.isPending) return;
    setError(null);
    try {
      await create.mutateAsync({ leadId: lead.id });
      navigate('/dashboard/allocations');
    } catch (e) {
      setError(friendlyError(e, 'Failed to request allocation'));
    }
  }

  return (
    <div className={styles.section}>
      <h2 className={styles.sectionTitle}>Allocation</h2>
      {deferred && (
        <p className={styles.helpText}>
          Allocation is not available for this plot size yet.
          {ready && !existing && !history.conflict ? ' No plot has been reserved.' : ''}
        </p>
      )}
      {error && <p role="alert" className={styles.warnText}>{error}</p>}
      {ready && !existing && history.cancelled && <p className={styles.helpText}>A previous allocation request was cancelled.</p>}
      {requests.isError ? (
        <p role="alert" className={styles.warnText}>
          Allocation requests could not be verified.{' '}
          <button type="button" className={styles.editLink} onClick={() => void requests.refetch()}>Retry allocation check</button>
        </p>
      ) : !ready ? (
        <p role="status" className={styles.helpText}>Checking allocation requests…</p>
      ) : history.conflict ? (
        <p role="alert" className={styles.warnText}>This client has conflicting allocation requests. Review their history in Allocations.</p>
      ) : existing ? (
        <p className={styles.helpText}>
          {existing.status === 'Allocated'
            ? `Plot ${existing.plotNumber} allocated.`
            : existing.status === 'Awaiting Authorization'
              ? 'Allocation request awaiting Management sign-off.'
              : 'Allocation request submitted — awaiting suggestion.'}{' '}
          <button type="button" className={styles.editLink} onClick={() => navigate('/dashboard/allocations')}>
            View in Allocations <ArrowRight className="inline size-3" aria-hidden="true" />
          </button>
        </p>
      ) : deferred ? null : eligibility.complete ? (
        <>
          <p className={styles.helpText}>
            {config.allocationThresholdPct}% payment threshold met (GHS {formatPipelineAmount(eligibility.paid)} of GHS {formatPipelineAmount(eligibility.target)}) — eligible to request allocation.
          </p>
          <button type="button" className={styles.btn} disabled={create.isPending} onClick={request}>
            {create.isPending ? 'Requesting…' : 'Request Allocation'}
          </button>
        </>
      ) : (
        <>
          <button type="button" className={styles.btn} disabled title={`Needs ${config.allocationThresholdPct}% paid before allocation can be requested`}>
            Request Allocation
          </button>
          <p className={styles.helpText}>
            GHS {formatPipelineAmount(eligibility.paid)} of GHS {formatPipelineAmount(eligibility.target)} ({config.allocationThresholdPct}% target) paid — GHS {formatPipelineAmount(eligibility.remaining)} more needed before this client is eligible for allocation.
          </p>
        </>
      )}
    </div>
  );
}

export function FollowUpSection({ lead }: { lead: Lead }) {
  const update = useUpdateLead();
  const logActivity = useLogActivity();
  const [editing, setEditing] = useState(false);
  const [markLost, setMarkLost] = useState(lead.stage === 'Lost');
  const [nextAction, setNextAction] = useState(lead.nextAction ?? '');
  const [nextActionDate, setNextActionDate] = useState(lead.nextActionDate ?? '');
  const [notes, setNotes] = useState(lead.notes ?? '');
  const [tags, setTags] = useState(lead.tags ?? '');
  const [siteVisit, setSiteVisit] = useState(lead.siteVisit === 'Yes');
  const [error, setError] = useState<string | null>(null);

  // Master Spec Section 4.6: "Next-action date overdue -> red overdue
  // state." today() as a plain string compare works fine for YYYY-MM-DD.
  const isOverdue = !!lead.nextActionDate && lead.nextActionDate < today() && lead.stage !== '4' && lead.stage !== 'Lost';

  if (!editing) {
    return (
      <div className={styles.section}>
        <div className={styles.sectionHeadRow}>
          <h2 className={styles.sectionTitle}>Follow-up</h2>
          <button type="button" className={styles.editLink} onClick={() => setEditing(true)}>
            Edit
          </button>
        </div>
        <div className={styles.readRow}>
          <span className={styles.readLabel}>Next step</span>
          <span>{lead.nextAction || '—'}</span>
        </div>
        <div className={styles.readRow}>
          <span className={styles.readLabel}>Due</span>
          <span className={isOverdue ? styles.overdueText : undefined}>
            {lead.nextActionDate ? lead.nextActionDate : '—'}
            {isOverdue ? ' · Overdue' : ''}
          </span>
        </div>
        <div className={styles.readRow}>
          <span className={styles.readLabel}>Tags</span>
          <span>{lead.tags || '—'}</span>
        </div>
        <div className={styles.readRow}>
          <span className={styles.readLabel}>Site visit</span>
          <span>{lead.siteVisit === 'Yes' ? 'Visited' : 'Not yet'}</span>
        </div>
        <FollowUpDraftBox lead={lead} />
      </div>
    );
  }

  return (
    <div className={styles.section}>
      <h2 className={styles.sectionTitle}>Follow-up</h2>
      <label className={styles.checkboxRow}>
        <input type="checkbox" checked={markLost} onChange={(e) => setMarkLost(e.target.checked)} /> Mark this lead as Lost
      </label>
      <div className={styles.field}>
        <label className={styles.label}>Next step agreed</label>
        <input className={styles.input} value={nextAction} onChange={(e) => setNextAction(e.target.value)} />
      </div>
      <div className={styles.field}>
        <label className={styles.label}>Due date (optional)</label>
        <input className={styles.input} type="date" value={nextActionDate} onChange={(e) => setNextActionDate(e.target.value)} />
      </div>
      <div className={styles.field}>
        <label className={styles.label}>Notes</label>
        <textarea className={styles.input} value={notes} onChange={(e) => setNotes(e.target.value)} style={{ minHeight: 60 }} />
      </div>
      <div className={styles.field}>
        <label className={styles.label}>Tags</label>
        <input className={styles.input} placeholder="e.g. VIP, Referral, Diaspora" value={tags} onChange={(e) => setTags(e.target.value)} />
      </div>
      <label className={styles.checkboxRow}>
        <input type="checkbox" checked={siteVisit} onChange={(e) => setSiteVisit(e.target.checked)} /> Client has visited the site
      </label>
      {error && <p className={styles.errorMsg}>{error}</p>}
      <div className={styles.actionsRow}>
        <button type="button" className={styles.cancelBtn} onClick={() => setEditing(false)}>
          Cancel
        </button>
        <button
          type="button"
          className={styles.btn}
          style={{ flex: 1 }}
          disabled={update.isPending}
          onClick={() => {
            setError(null);
            update
              .mutateAsync({
                id: lead.id,
                patch: {
                  stage: markLost ? 'Lost' : lead.stage,
                  nextAction: nextAction.trim(),
                  nextActionDate: nextActionDate || null,
                  notes: notes.trim(),
                  tags: tags.trim(),
                  siteVisit: siteVisit ? 'Yes' : lead.siteVisit ?? undefined,
                  expectedVersion: lead.version ?? undefined,
                },
              })
              .then(
                () => {
                  if (markLost !== (lead.stage === 'Lost')) {
                    logActivity(lead.name, markLost ? 'Stage changed to Lost' : 'Stage reopened from Lost', markLost ? 'Marked Lost from the Follow-up section' : null, lead.id);
                  }
                  setEditing(false);
                },
                (e) => setError(friendlyError(e, 'Failed to save')),
              );
          }}
        >
          {update.isPending ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}

// Real LLM-drafted follow-up message -- the master spec's own named safe
// use (Section 22: "summarize long lead notes and recommend follow-up
// wording"). A tap-to-generate mutation, not something that fires on
// every screen open -- drafting is a deliberate action, and every draft
// costs a real Groq call. Copy button uses the Clipboard API directly
// (no confirmation needed -- copying text to the clipboard isn't a
// side-effectful action on anyone else's data).
function FollowUpDraftBox({ lead }: { lead: Lead }) {
  const draft = useFollowUpDraft();
  const [copied, setCopied] = useState(false);

  if (!draft.data && !draft.isPending) {
    return (
      <button type="button" className={styles.aiDraftBtn} onClick={() => draft.mutate(lead)}>
        AI: Draft a follow-up message
      </button>
    );
  }

  async function copy() {
    if (!draft.data) return;
    await navigator.clipboard.writeText(draft.data).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className={styles.aiDraftBox}>
      <div className={styles.aiDraftHead}>
        <span className={styles.aiBadge}>AI</span>
        <span className={styles.readLabel}>Follow-up draft</span>
      </div>
      {draft.isPending && <p className={styles.helpText}>Drafting…</p>}
      {draft.data && <p className={styles.aiDraftText}>{draft.data}</p>}
      {draft.data && (
        <div className={styles.aiDraftActions}>
          <button type="button" className={styles.aiDraftCopyBtn} onClick={copy}>
            {copied ? (<span className="inline-flex items-center gap-1">Copied <Check className="size-3" aria-hidden="true" /></span>) : 'Copy'}
          </button>
          <button type="button" className={styles.aiDraftRetryBtn} onClick={() => draft.mutate(lead)}>
            Redraft
          </button>
        </div>
      )}
    </div>
  );
}

// Master Spec Section 4's Site Visits lead-record section -- real
// site_visits.lead_id FK (see SiteVisit.leadId's own comment), not a
// name-match guess at read time.
export function SiteVisitsSection({ lead }: { lead: Lead }) {
  const history = useSiteVisitsForLead(lead.id);

  return (
    <div className={styles.section}>
      <div className={styles.sectionHeadRow}>
        <h2 className={styles.sectionTitle}>Site visits</h2>
        <SiteVisitRouteLink
          className={`${styles.editLink} ${styles.siteVisitBookingLink}`}
          href={`/dashboard/site-visits/new?leadId=${encodeURIComponent(lead.id)}`}
        >
          Log a visit
        </SiteVisitRouteLink>
      </div>
      {history.isPending && <p className={styles.emptyMsg} role="status">Loading site visits…</p>}
      {history.isError && <p className={styles.emptyMsg} role="alert">Could not verify site visits for this lead. <button type="button" className={styles.editLink} onClick={() => void history.refetch()}>Retry</button></p>}
      {history.isSuccess && history.data.length === 0 && <p className={styles.emptyMsg}>No site visits logged for this lead yet.</p>}
      {history.isSuccess && history.data.map((v) => (
        <div className={styles.readRow} key={v.id}>
          <span className={styles.readLabel}>
            {v.visitDate} {v.visitTime ? `· ${v.visitTime}` : ''}
          </span>
          <span>
            {v.site}
            {v.plot ? ` · ${v.plot}` : ''} · {v.status}
          </span>
        </div>
      ))}
    </div>
  );
}

// Master Spec Section 4's combined Activity timeline -- real
// activity_log.lead_id FK, populated by the payment-decision RPCs
// (approve/decline/needs-correction/resubmit) and manual writes.
// docs/plans/28-company-leads-engagement-upgrade-plan.md Phase 1 -- now
// shows the real method/outcome/note/follow fields (previously only
// written by a handful of system auto-calls, never shown), and gains
// its own "Log a call" action so a manual contact record can be added
// from any lead's detail page, not just Company Leads' own list/Call
// Log screens.
export function ActivitySection({ lead }: { lead: Lead }) {
  const { data: entries, isPending, isError, refetch } = useActivityForLead(lead.id);
  const [logOpen, setLogOpen] = useState(false);

  return (
    <div className={styles.section}>
      <div className={styles.sectionHeadRow}>
        <h2 className={styles.sectionTitle}>Activity</h2>
        <button type="button" className={styles.editLink} onClick={() => setLogOpen(true)}>
          Log a call
        </button>
      </div>
      {isPending && <p className={styles.emptyMsg} role="status">Loading activity…</p>}
      {isError && (
        <div className={styles.emptyMsg} role="alert">
          Could not load activity.{" "}
          <button type="button" className={styles.editLink} onClick={() => { void refetch(); }}>Retry</button>
        </div>
      )}
      {!isPending && !isError && entries?.length === 0 && <p className={styles.emptyMsg}>No activity recorded for this lead yet.</p>}
      {!isError && entries?.map((a) => (
        <div className={styles.historyRow} key={a.id}>
          <div className={styles.historyMain}>
            <div className={styles.historyDate}>
              {a.action}
              {a.method ? ` · ${a.method}` : ''}
              {a.outcome ? ` · ${a.outcome}` : ''}
            </div>
            {(a.note || a.detail) && <div className={styles.readLabel}>{a.note || a.detail}</div>}
            {a.follow && <div className={styles.readLabel}>Follow up: {a.follow}</div>}
          </div>
          <CallTimingSummary entry={a} />
        </div>
      ))}
      <LogCallDialog lead={lead} open={logOpen} onOpenChange={setLogOpen} />
    </div>
  );
}

// docs/plans/43-site-manager-report-and-client-id-integration-master-plan.md
// §4.2 (Phase G) -- a real per-client cost-attribution ledger, so
// Management can see what the company has actually spent getting this
// client this far (site-visit transport/refreshment costs to date, split
// evenly across whoever attended that day) without reverse-engineering it
// from Site Visit Authorization's own weekly forms. Every row here is
// written server-side by a trigger on site_visits.attended -- read-only
// here, no "log a cost" action, since nothing in this app writes this
// table directly.
export function CostAttributionSection({ lead }: { lead: Lead }) {
  const { data: attributions } = useCostAttributionsForLead(lead.id);
  if (!attributions || attributions.length === 0) return null;
  const total = attributions.reduce((sum, a) => sum + a.amount, 0);
  return (
    <div className={styles.section}>
      <div className={styles.sectionHeadRow}>
        <h2 className={styles.sectionTitle}>Cost to date</h2>
        <span className={styles.readLabel}>{ghs(total)}</span>
      </div>
      {attributions.map((a) => (
        <div className={styles.readRow} key={a.id}>
          <span className={styles.readLabel}>{a.createdAt.slice(0, 10)}</span>
          <span>
            {a.note || a.sourceType} · {ghs(a.amount)}
          </span>
        </div>
      ))}
    </div>
  );
}

// docs/plans/41-complete-system-findings-and-phased-fix-plan.md Phase 4
// (C2.2): Enquiries/Complaints have no structural link to a real lead today
// -- read-only, same real list-of-rows pattern as SiteVisitsSection above
// (no "log a new one from here" action, since both apps' own real create
// flows live on their own standalone screens, not this one).
export function ComplaintsSection({ lead }: { lead: Lead }) {
  const { data: complaints } = useComplaintsForLead(lead.id);
  if (!complaints || complaints.length === 0) return null;
  return (
    <div className={styles.section}>
      <h2 className={styles.sectionTitle}>Complaints</h2>
      {complaints.map((c) => (
        <div className={styles.readRow} key={c.id}>
          <span className={styles.readLabel}>{c.createdAt.slice(0, 10)}</span>
          <span>
            {c.category || 'Complaint'} · {c.status}
          </span>
        </div>
      ))}
    </div>
  );
}

export function EnquiriesSection({ lead }: { lead: Lead }) {
  const { data: enquiries } = useEnquiriesForLead(lead.id);
  if (!enquiries || enquiries.length === 0) return null;
  return (
    <div className={styles.section}>
      <h2 className={styles.sectionTitle}>Enquiries</h2>
      {enquiries.map((e) => (
        <div className={styles.readRow} key={e.id}>
          <span className={styles.readLabel}>{e.createdAt.slice(0, 10)}</span>
          <span>
            {e.types || 'Enquiry'} · {e.status}
          </span>
        </div>
      ))}
    </div>
  );
}

// C2.9: Notes had zero linkage to any business entity before Phase 3 added
// a real lead_id FK. This is the one of the three that needs a real write
// action (not just a read-only list) -- a note doesn't exist anywhere else
// to link from, unlike Complaints/Enquiries which already have their own
// standalone create screens. "Attach an existing note" searches the
// viewer's own notes (RLS already scopes notes to owner_key=my_key()); "New
// note for this lead" creates one pre-linked.
export function NotesSection({ lead }: { lead: Lead }) {
  const profile = useSessionStore((s) => s.profile);
  const { data: notes } = useNotesForLead(lead.id);
  const saveNote = useSaveNote(profile?.key);
  const [composing, setComposing] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function createLinkedNote() {
    setError(null);
    if (!title.trim() && !body.trim()) return;
    try {
      await saveNote.mutateAsync({ title: title.trim(), body: body.trim(), leadId: lead.id });
      setTitle('');
      setBody('');
      setComposing(false);
    } catch (e) {
      setError(friendlyError(e, 'Failed to save note'));
    }
  }

  return (
    <div className={styles.section}>
      <div className={styles.sectionHeadRow}>
        <h2 className={styles.sectionTitle}>Personal notes</h2>
        {!composing && (
          <button type="button" className={styles.editLink} onClick={() => setComposing(true)}>
            Add a note
          </button>
        )}
      </div>
      {(!notes || notes.length === 0) && !composing && <p className={styles.emptyMsg}>No personal notes linked to this lead yet.</p>}
      {notes?.map((n) => (
        <div className={styles.readRow} key={n.id}>
          <span className={styles.readLabel}>{n.updatedAt.slice(0, 10)}</span>
          <span><strong>{n.title || 'Untitled note'}</strong>{n.body && <span className="mt-1 block whitespace-pre-wrap break-words text-sm">{n.body}</span>}</span>
        </div>
      ))}
      {composing && (
        <>
          <div className={styles.field}>
            <label className={styles.label}>Title</label>
            <input className={styles.input} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Untitled note" autoFocus />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>Note</label>
            <textarea className={styles.input} style={{ minHeight: 70 }} value={body} onChange={(e) => setBody(e.target.value)} />
          </div>
          {error && <p className={styles.errorMsg}>{error}</p>}
          <div className={styles.actionsRow}>
            <button type="button" className={styles.cancelBtn} onClick={() => { setComposing(false); setTitle(''); setBody(''); setError(null); }}>
              Cancel
            </button>
            <button type="button" className={styles.btn} style={{ flex: 1 }} disabled={saveNote.isPending} onClick={createLinkedNote}>
              {saveNote.isPending ? 'Saving…' : 'Save, linked to this lead'}
            </button>
          </div>
        </>
      )}
      <ExistingNoteLinker lead={lead} ownKey={profile?.key} />
    </div>
  );
}

// "Attach an existing note" -- search the viewer's own notes (useNotes,
// already scoped to owner_key=my_key() by the real notes_sel RLS) and link
// one that was written before this lead's own Notes section existed.
function ExistingNoteLinker({ lead, ownKey }: { lead: Lead; ownKey: string | undefined }) {
  const { data: myNotes } = useNotes(ownKey);
  const saveNote = useSaveNote(ownKey);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  if (!open) {
    return (
      <button type="button" className={styles.editLink} style={{ marginTop: 8 }} onClick={() => setOpen(true)}>
        Attach an existing note
      </button>
    );
  }

  const unlinked = (myNotes ?? []).filter((n) => !n.leadId);
  const filtered = unlinked.filter((n) => !query.trim() || n.title.toLowerCase().includes(query.trim().toLowerCase()));

  function pick(note: Note) {
    saveNote.mutateAsync({ id: note.id, title: note.title, body: note.body, leadId: lead.id }).then(() => setOpen(false));
  }

  return (
    <div className={styles.field} style={{ marginTop: 8 }}>
      <input className={styles.input} placeholder="Search your notes by title…" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
      <div style={{ maxHeight: 160, overflowY: 'auto', marginTop: 6 }}>
        {filtered.length === 0 && <p className={styles.emptyMsg}>No unlinked notes match.</p>}
        {filtered.map((n) => (
          <button type="button" key={n.id} className={styles.dangerOptionBtn} style={{ marginBottom: 6, width: '100%' }} onClick={() => pick(n)}>
            <div className={styles.dangerOptionTitle}>{n.title || 'Untitled note'}</div>
          </button>
        ))}
      </div>
      <button type="button" className={styles.cancelBtn} style={{ marginTop: 6 }} onClick={() => setOpen(false)}>
        Cancel
      </button>
    </div>
  );
}

// Master Spec Section 4's Audit Trail section -- manager-only per
// audit_events' own RLS. Merges entity_type='lead' events (archive/
// restore) with entity_type='payment' events for this lead's own
// payments (approve/decline/needs-correction/resubmit).
export function AuditTrailSection({ leadId, paymentIds }: { leadId: string; paymentIds: string[] }) {
  const profile = useSessionStore((s) => s.profile);
  const audit = useAuditForLead(leadId, paymentIds);
  const events = audit.isSuccess && !audit.isPaused && !audit.isFetching ? audit.data : undefined;

  if (!profile?.key || profile.role !== 'manager' || profile.active === false) return null;

  return (
    <div className={styles.section}>
      <h2 className={styles.sectionTitle}>Audit trail</h2>
      <p className={styles.emptyMsg}>Recent activity: up to 200 lead events and 200 linked payment events.</p>
      {audit.isError || audit.isPaused ? <p role="alert" className={styles.emptyMsg}>Could not load audit events. <button type="button" disabled={audit.isFetching} onClick={() => void audit.refetch()}>Retry audit</button></p>
        : !events ? <p role="status">Loading audit events…</p>
        : events.length === 0 && <p className={styles.emptyMsg}>No audit events for this lead yet.</p>}
      {events?.map((e) => (
        <div className={styles.historyRow} key={e.id}>
          <div className={styles.historyMain}>
            <div className={styles.historyDate}>{e.summary}</div>
          </div>
          <span className={styles.readLabel}>{e.createdAt.slice(0, 10)}</span>
        </div>
      ))}
    </div>
  );
}

export function DocumentationSection({ lead }: { lead: Lead }) {
  const canView = useCanViewDocStage();
  const updateStage = useUpdateLeadDocStage();
  const [stage, setStage] = useState(lead.docStage ?? '');
  const [done, setDone] = useState(false);

  if (!canView) return null;

  const currentLabel = DOC_STAGES.find((d) => d.key === lead.docStage)?.label;

  return (
    <div className={styles.section}>
      <h2 className={styles.sectionTitle}>Documentation &amp; allocation</h2>
      <p className={styles.helpText}>{currentLabel ? `Currently: ${currentLabel}` : 'Not started yet — the client sees no progress bar until this is set.'}</p>
      <div className={styles.field}>
        <select className={styles.input} value={stage} onChange={(e) => setStage(e.target.value)}>
          <option value="">— Not started —</option>
          {DOC_STAGES.map((d) => (
            <option key={d.key} value={d.key}>
              {d.label}
            </option>
          ))}
        </select>
      </div>
      <button
        type="button"
        className={styles.btn}
        disabled={!stage || updateStage.isPending}
        onClick={() => updateStage.mutateAsync({ id: lead.id, stage }).then(() => { setDone(true); setTimeout(() => setDone(false), 2000); })}
      >
        {updateStage.isPending ? 'Updating…' : done ? (<span className="inline-flex items-center gap-1">Updated <Check className="size-3" aria-hidden="true" /></span>) : 'Update stage'}
      </button>
    </div>
  );
}

// Master Spec Section 4.5's exact reason set: Wrong data, Duplicate lead,
// Client cancelled/refund, Client requested removal, Other (free text).
// Refund/cancellation is the one that runs the real allocation-reversal
// workflow (vacating any plot allocated to this client) rather than just
// archiving the record.
const DELETE_REASONS = [
  { key: 'wrong', label: 'Wrong data', detail: "I'll re-create this lead correctly.", runsReversal: false },
  { key: 'duplicate', label: 'Duplicate lead', detail: 'This client already has another lead record.', runsReversal: false },
  { key: 'refund', label: 'Client cancelled / refund', detail: 'Any plot allocated to them becomes Available again.', runsReversal: true },
  { key: 'removal', label: 'Client requested removal', detail: 'The client asked to be taken out of the system.', runsReversal: false },
  { key: 'other', label: 'Other reason', detail: 'Describe why below.', runsReversal: false },
] as const;
type DeleteReasonKey = (typeof DELETE_REASONS)[number]['key'];

export function DangerZoneSection({ lead, onDeleted }: { lead: Lead; onDeleted: () => void }) {
  const del = useDeleteLead();
  const { data: plots } = usePlots();
  const updatePlot = useUpdatePlot();
  const [reasonKey, setReasonKey] = useState<DeleteReasonKey | null>(null);
  const [otherText, setOtherText] = useState('');

  const selected = DELETE_REASONS.find((r) => r.key === reasonKey);
  const finalReason = reasonKey === 'other' ? otherText.trim() : (selected?.label ?? '');

  async function confirmDelete() {
    if (!finalReason) return;
    if (selected?.runsReversal) {
      const toVacate = (plots ?? []).filter((p) => p.status === 'Allocated' && p.clientName && p.clientName.trim().toLowerCase() === lead.name.trim().toLowerCase());
      for (const p of toVacate) {
        await updatePlot.mutateAsync({ id: p.id, patch: { status: 'Available', clientName: null, clientContact: null, agentKey: null } }).catch(() => {});
      }
    }
    await del.mutateAsync({ id: lead.id, reason: finalReason });
    onDeleted();
  }

  if (selected) {
    return (
      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>Archive {lead.name}?</h2>
        <p className={styles.helpText}>
          Management can restore this later, but it leaves the active pipeline immediately.{selected.runsReversal ? ' Any plot allocated to them will automatically become Available again.' : ''}
        </p>
        {reasonKey === 'other' && (
          <textarea
            className={styles.input}
            style={{ minHeight: 60, marginTop: 8 }}
            placeholder="Reason (required)"
            value={otherText}
            onChange={(e) => setOtherText(e.target.value)}
            autoFocus
          />
        )}
        {del.isError && <p className={styles.errorMsg}>{friendlyError(del.error, 'Failed to archive this lead')}</p>}
        <div className={styles.actionsRow}>
          <button type="button" className={styles.cancelBtn} onClick={() => setReasonKey(null)}>
            Cancel
          </button>
          <button type="button" className={styles.dangerBtn} style={{ flex: 1 }} disabled={del.isPending || !finalReason} onClick={confirmDelete}>
            {del.isPending ? 'Archiving…' : 'Yes, archive'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.section}>
      <h2 className={styles.sectionTitle}>Danger zone</h2>
      <p className={styles.helpText}>Archives {lead.name} out of the active pipeline. Management can see why and restore it.</p>
      <div className={styles.dangerOptions}>
        {DELETE_REASONS.map((r) => (
          <button type="button" key={r.key} className={styles.dangerOptionBtn} onClick={() => setReasonKey(r.key)}>
            <div className={styles.dangerOptionTitle}>{r.label}</div>
            <div className={styles.helpText}>{r.detail}</div>
          </button>
        ))}
      </div>
    </div>
  );
}


