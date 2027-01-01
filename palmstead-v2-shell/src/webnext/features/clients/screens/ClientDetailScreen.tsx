"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuthStore } from '@/stores/auth/auth-store';
import { ArrowLeft, Check, Download, Link2, X } from 'lucide-react';
import { requireSupabase } from '@/lib/supabase.client';
// biome-ignore lint/correctness/noUndeclaredDependencies: this resolves through the local webnext router shim.
import { useNavigate, useParams } from 'react-router';
import { ghs, fmtLongDate } from '../../../shared/lib/format';
import { CallTimingSummary } from '../../../shared/ui/CallTimingSummary';
import { Icon, type IconName } from '../../../shared/ui/Icon';
import { approvedEntriesByLead, comparePaidBalance } from "../../payments/lib/paymentBalanceEvidence";
import { useDownloadReceipt, useIssueReceiptLink } from '../../payments/hooks/useReceipt';
import { describePaymentStatus } from '../../payments/lib/paymentStatus';
import { StageBadge } from '../../pipeline/components/StageBadge';
import { LeadConversationTimeline } from '../../pipeline/components/LeadConversationTimeline';
import { qtyOfType } from '../../pipeline/lib/pipelineLogic';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useClients } from '../hooks/useClients';
import { useClientRelatedData } from '../hooks/useClientRelatedData';
import { directoryClientPath, directoryPersonKey, matchesUnlinkedDirectoryRecord, resolveDirectoryClient } from '../lib/groupClients';
import { readReceiptApprovalHistory } from '../../payments/lib/receiptApprovalSnapshot';
import { buildClientDossierPdf } from '../lib/clientDossierPdf';
import { readConversationAuthorNames, readLeadConversations } from '../../pipeline/lib/readLeadConversations';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { downloadBlob } from '../../../shared/lib/download';
import type { ActivityLogEntry, ContractGeneration, SiteVisit } from '../../../types/domain';
import styles from './ClientDetailScreen.module.css';

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

function StatusChip({ tone, children }: { tone: 'ok' | 'warn' | 'dgr' | 'muted'; children: React.ReactNode }) {
  return <span className={`${styles.chip} ${styles[`chip_${tone}`]}`}>{children}</span>;
}

type JourneyKind = 'contact' | 'visit' | 'payment' | 'allocation' | 'contract' | 'case';
type JourneyEvent = { id: string; kind: JourneyKind; at: string; title: string; detail: string; activity?: ActivityLogEntry };
const journeyFilters: Array<{ value: 'all' | JourneyKind; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'contact', label: 'Contact' },
  { value: 'visit', label: 'Visits' },
  { value: 'payment', label: 'Payments' },
  { value: 'allocation', label: 'Allocations' },
  { value: 'contract', label: 'Contracts' },
  { value: 'case', label: 'Cases' },
];

function eventDate(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat('en-GH', { day: 'numeric', month: 'short', year: 'numeric' }).format(parsed);
}

function ClientJourney({ events, loading }: { events: JourneyEvent[]; loading: boolean }) {
  const [filter, setFilter] = useState<'all' | JourneyKind>('all');
  const [limit, setLimit] = useState(12);
  const filtered = filter === 'all' ? events : events.filter((event) => event.kind === filter);
  return (
    <section className={styles.journey} aria-label="Client activity history">
      <div className={styles.journeyHead}>
        <div>
          <h2 className={styles.journeyTitle}>Client history</h2>
          <p className={styles.journeyIntro}>A dated view of this client’s contacts, visits, payments and documents.</p>
        </div>
        <span className={styles.journeyTotal}>{events.length} records</span>
      </div>
      <div className={styles.journeyFilters} role="group" aria-label="Filter client history">
        {journeyFilters.map(({ value, label }) => (
          <button key={value} type="button" className={`${styles.journeyFilter} ${filter === value ? styles.journeyFilterActive : ''}`}
            aria-pressed={filter === value} onClick={() => { setFilter(value); setLimit(12); }}>
            {label}
          </button>
        ))}
      </div>
      <div className={styles.journeyList}>
        {loading && <div className={styles.emptyRow}>Loading client history…</div>}
        {!loading && filtered.length === 0 && <div className={styles.emptyRow}>No {filter === 'all' ? '' : `${filter} `}records found for this client.</div>}
        {!loading && filtered.slice(0, limit).map((event) => (
          <div key={event.id} className={styles.journeyItem}>
            <span className={styles.journeyMarker} aria-hidden="true" />
            <div className={styles.journeyContent}>
              <div className={styles.journeyItemHead}>
                <strong>{event.title}</strong>
                {!event.activity && <time dateTime={event.at}>{eventDate(event.at)}</time>}
              </div>
              <div className={styles.journeyDetail}>{event.detail}</div>
              {event.activity && <CallTimingSummary entry={event.activity} />}
            </div>
          </div>
        ))}
        {!loading && filtered.length > limit && (
          <button type="button" className={styles.journeyMore} onClick={() => setLimit((current) => current + 12)}>
            Show more ({filtered.length - limit} remaining)
          </button>
        )}
      </div>
    </section>
  );
}

function ContractPdfAction({ generation }: { generation: Pick<ContractGeneration, 'pdfStoragePath'> }) {
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function prepareLink() {
    if (!generation.pdfStoragePath) return;
    setLoading(true);
    setError(null);
    setSignedUrl(null);
    try {
      const { data, error: storageError } = await requireSupabase()
        .storage.from('contract-pdfs').createSignedUrl(generation.pdfStoragePath, 300);
      if (storageError) throw storageError;
      if (!data?.signedUrl) throw new Error('A secure PDF link could not be created.');
      setSignedUrl(data.signedUrl);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The contract PDF could not be opened.');
    } finally {
      setLoading(false);
    }
  }

  if (!generation.pdfStoragePath) return <StatusChip tone="muted">PDF not stored</StatusChip>;
  return (
    <div className={styles.contractActions}>
      <button type="button" className={styles.contractAction} disabled={loading} onClick={prepareLink}>
        <Download aria-hidden="true" />
        {loading ? 'Preparing…' : signedUrl ? 'Refresh link' : 'Get PDF'}
      </button>
      {signedUrl && <a className={styles.contractLink} href={signedUrl} target="_blank" rel="noopener noreferrer">Open PDF</a>}
      {error && <span className={styles.contractError} role="alert">{error}</span>}
    </div>
  );
}

// Master Rebuild Spec 17.2: "Open customer -> all related leads, payments,
// visits, allocations, contracts and complaints." The one gap this screen
// exists to close -- Client Database used to only ever show a client's
// deals, nothing else the business actually tracks about them. Same split-
// view drawer language as Pipeline's own lead detail (non-modal, closes via
// its own button, list stays live behind it) -- one detail-panel pattern
// for the whole app, not a second bespoke one for clients.
export function ClientDetailScreen() {
  const navigate = useNavigate();
  const { key: rawKey } = useParams<{ key: string }>();
  const key = rawKey ? decodeURIComponent(rawKey) : '';
  const profile = useSessionStore((s) => s.profile);
  const register = useClients();
  const { data: clients, leads } = register;
  const { client, choices } = useMemo(() => resolveDirectoryClient(clients ?? [], key), [clients, key]);
  const { data: related, isLoading: relatedLoading, error: relatedError, isFetching: relatedFetching, refetch: retryRelated } = useClientRelatedData(client?.leadIds ?? []);
  const { data: config } = useConfig();
  const downloadReceipt = useDownloadReceipt();
  const issueReceiptLink = useIssueReceiptLink();
  const [copiedReceiptId, setCopiedReceiptId] = useState<string | null>(null);
  const [receiptLinks, setReceiptLinks] = useState<Record<string, string>>({});
  const [proofError, setProofError] = useState<string | null>(null);
  const [dossierBusy, setDossierBusy] = useState(false);
  const [dossierError, setDossierError] = useState<string | null>(null);
  const clientLeads = useMemo(() => (leads ?? []).filter((l) => client?.leadIds.includes(l.id)), [leads, client]);
  const leadIdSet = useMemo(() => new Set(client?.leadIds ?? []), [client]);
  const dossierRequest = useRef<AbortController | null>(null);
  const dossierScope = JSON.stringify([key, profile?.key, profile?.role, profile?.active, [...leadIdSet].sort()]);
  const dossierLatest = useRef({ scope: dossierScope, related, clientLeads, config, relatedError });
  dossierLatest.current = { scope: dossierScope, related, clientLeads, config, relatedError };
  useEffect(() => {
    setDossierBusy(false);
    setDossierError(null);
    return () => { dossierRequest.current?.abort(); dossierRequest.current = null; };
  }, [dossierScope]);

  const payments = useMemo(() => (related?.payments ?? []).filter((p) => leadIdSet.has(p.leadId)), [related, leadIdSet]);
  const ledgerGaps = useMemo(() => {
    if (!related) return [];
    const entries = approvedEntriesByLead(payments);
    return clientLeads.flatMap((lead) => {
      const evidence = comparePaidBalance(lead.amtPaid, entries.get(lead.id) ?? []);
      return evidence?.difference === 0 ? []
        : [{ leadId: lead.id, plotType: lead.plotType, approvedTotal: evidence?.approvedTotal ?? null, recordedTotal: lead.amtPaid }];
    });
  }, [clientLeads, payments, related]);
  const siteVisits = useMemo(
    () => (related?.siteVisits ?? []).filter((v) => (v.leadId ? leadIdSet.has(v.leadId) : matchesUnlinkedDirectoryRecord(client, v.name, v.contact))),
    [related, leadIdSet, client]
  );
  const allocations = useMemo(() => (related?.allocations ?? []).filter((a) => leadIdSet.has(a.leadId)), [related, leadIdSet]);
  const contractRequests = useMemo(() => (related?.contractRequests ?? []).filter((r) => leadIdSet.has(r.leadId)), [related, leadIdSet]);
  // Keep the exact-client check at render as well as in the scoped reader.
  const contracts = useMemo(() => (related?.contracts ?? []).filter((c) => leadIdSet.has(c.leadId)), [related, leadIdSet]);
  const contractGenerations = useMemo(
    () => (related?.contractGenerations ?? []).filter((generation) => generation.leadId != null && leadIdSet.has(generation.leadId)),
    [related, leadIdSet]
  );
  const metadataOnlyContracts = useMemo(() => {
    const matchedGenerationIds = new Set<string>();
    return contracts.filter((contract) => {
      const contractTime = Date.parse(contract.createdAt);
      const match = contractGenerations.find((generation) => {
        if (matchedGenerationIds.has(generation.id) || generation.leadId !== contract.leadId || generation.generatedBy !== contract.createdBy) return false;
        const generationTime = Date.parse(generation.generatedAt);
        return Number.isFinite(contractTime) && Number.isFinite(generationTime) && Math.abs(generationTime - contractTime) <= 60_000;
      });
      if (match) {
        matchedGenerationIds.add(match.id);
        return false;
      }
      return true;
    });
  }, [contracts, contractGenerations]);
  const complaints = useMemo(() => (related?.complaints ?? []).filter((co) => (co.leadId ? leadIdSet.has(co.leadId) : matchesUnlinkedDirectoryRecord(client, co.name ?? '', co.contact ?? ''))), [related, client, leadIdSet]);
  const journey = useMemo<JourneyEvent[]>(() => {
    const events: JourneyEvent[] = [];
    for (const lead of clientLeads) events.push({ id: `lead-${lead.id}`, kind: 'contact', at: lead.date, title: 'Lead opened', detail: `${lead.plotType} · ${ghs(lead.grandTotal)}` });
    for (const entry of related?.activity ?? []) {
      if (!entry.leadId || !leadIdSet.has(entry.leadId)) continue;
      events.push({ id: `activity-${entry.id}`, kind: 'contact', at: entry.createdAt, activity: entry, title: entry.action || 'Client contact', detail: [entry.outcome, entry.detail, entry.note, entry.agentName].filter(Boolean).join(' · ') });
    }
    for (const visit of siteVisits) events.push({ id: `visit-${visit.id}`, kind: 'visit', at: visit.visitDate || visit.createdAt, title: `Site visit · ${visit.status}`, detail: [visit.site, visit.plot, visit.agentName].filter(Boolean).join(' · ') });
    for (const payment of payments) events.push({ id: `payment-${payment.id}`, kind: 'payment', at: payment.date, title: `${ghs(payment.amount)} payment`, detail: [describePaymentStatus(payment.status).label, payment.paymentMethod, payment.receiptNumber].filter(Boolean).join(' · ') });
    for (const allocation of allocations) events.push({ id: `allocation-${allocation.id}`, kind: 'allocation', at: allocation.createdAt, title: `Allocation · ${allocation.status}`, detail: allocation.plotNumber || 'Plot selection pending' });
    for (const contract of contractGenerations) events.push({ id: `contract-${contract.id}`, kind: 'contract', at: contract.generatedAt, title: 'Contract of Sale generated', detail: [contract.versionNumberSnapshot ? `Version ${contract.versionNumberSnapshot}` : null, contract.generatedByName].filter(Boolean).join(' · ') });
    for (const request of contractRequests) events.push({ id: `contract-request-${request.id}`, kind: 'contract', at: request.createdAt, title: `Contract requested · ${request.status}`, detail: request.requestedByName });
    for (const complaint of complaints) events.push({ id: `case-${complaint.id}`, kind: 'case', at: complaint.createdAt, title: complaint.category || 'Client case', detail: [complaint.status, complaint.priority].filter(Boolean).join(' · ') });
    return events.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0) || a.id.localeCompare(b.id));
  }, [clientLeads, related?.activity, leadIdSet, siteVisits, payments, allocations, contractGenerations, contractRequests, complaints]);

  async function shareReceipt(paymentId: string, leadId: string) {
    const payment = payments.find((item) => item.id === paymentId);
    const lead = clientLeads.find((item) => item.id === leadId);
    if (!payment || !lead) return;
    const link = await issueReceiptLink.mutateAsync({ payment, lead });
    setReceiptLinks((current) => ({ ...current, [payment.id]: link }));
    try {
      await navigator.clipboard.writeText(link);
      setCopiedReceiptId(payment.id);
      window.setTimeout(() => setCopiedReceiptId((current) => (current === payment.id ? null : current)), 2500);
    } catch {
      setCopiedReceiptId(null);
    }
  }

  async function downloadDossier() {
    if (dossierRequest.current || !client || !related || !config || !profile?.active || relatedError || clientLeads.length !== client.leadIds.length) return;
    const controller = new AbortController();
    dossierRequest.current = controller;
    const { signal } = controller;
    const ensureCurrent = () => {
      signal.throwIfAborted();
      const current = useAuthStore.getState().profile;
      const latest = dossierLatest.current;
      if (current?.key !== profile.key || current?.role !== profile.role || current.active !== true ||
          latest.scope !== dossierScope || latest.related !== related || latest.clientLeads !== clientLeads ||
          latest.config !== config || latest.relatedError) {
        throw new Error('The client record changed while preparing the PDF. No PDF was saved. Please retry.');
      }
    };
    setDossierBusy(true);
    setDossierError(null);
    try {
      const db = requireSupabase();
      // Read all selected conversation records using the same counted reader
      // as the timeline. The old short-page check silently omitted rows
      // when the API applied a smaller cap than the requested page size.
      const conversations = await readLeadConversations(db, client.leadIds, signal, { ascending: true, exportLimit: 2_500 });
      const authorNames = await readConversationAuthorNames(db, conversations, signal);
      ensureCurrent();
      const contractPdfs: Array<{ label: string; bytes: ArrayBuffer }> = [];
      const missingContractPdfs: string[] = metadataOnlyContracts.map((contract) => `Contract ${contract.id}: record exists, stored PDF unavailable`);
      for (const generation of contractGenerations) {
        ensureCurrent();
        if (!generation.pdfStoragePath) {
          missingContractPdfs.push(`Contract ${generation.id}: stored PDF unavailable`);
          continue;
        }
        try {
          const { data, error } = await db.storage.from('contract-pdfs').createSignedUrl(generation.pdfStoragePath, 300);
          if (error || !data?.signedUrl) throw error ?? new Error('Secure link unavailable');
          const response = await fetch(data.signedUrl, { signal });
          if (!response.ok) throw new Error('Stored PDF unavailable');
          contractPdfs.push({ label: `Contract ${generation.versionNumberSnapshot ?? generation.id}`, bytes: await response.arrayBuffer() });
        } catch {
          signal.throwIfAborted();
          missingContractPdfs.push(`Contract ${generation.id}: stored PDF could not be retrieved`);
        }
      }
      const exactVisits = siteVisits.filter((visit) => visit.leadId && leadIdSet.has(visit.leadId));
      const exactComplaints = complaints.filter((item) => item.leadId && leadIdSet.has(item.leadId));
      const bytes = await buildClientDossierPdf({
        client, leads: clientLeads, payments, visits: exactVisits,
        loadReceiptHistory: (payment, receiptNumber) => readReceiptApprovalHistory(db, payment, receiptNumber),
        unlinkedVisitCount: siteVisits.length - exactVisits.length,
        unlinkedCaseCount: complaints.length - exactComplaints.length,
        allocations, contractRequests, contractGenerations, complaints: exactComplaints,
        activity: related.activity.filter((item) => item.leadId && leadIdSet.has(item.leadId)),
        conversations,
        authorNames,
        contractPdfs, missingContractPdfs, config,
        generatedBy: profile.name,
      });
      ensureCurrent();
      const { data: auth, error: authError } = await db.auth.getUser();
      signal.throwIfAborted();
      if (authError || !auth.user) throw new Error('Sign in again before exporting this client record. No PDF was saved.');
      const { data: viewer, error: viewerError } = await db.from('profiles')
        .select('id,agent_key,role,active').eq('id', auth.user.id).abortSignal(signal).maybeSingle();
      if (viewerError || viewer?.id !== auth.user.id || viewer.agent_key !== profile.key ||
          viewer.role !== profile.role || viewer.active !== true) {
        throw new Error('Your access could not be verified. No PDF was saved.');
      }
      ensureCurrent();
      downloadBlob(new Blob([Uint8Array.from(bytes).buffer as ArrayBuffer], { type: 'application/pdf' }),
        `Client_Record_${client.name.replace(/[^a-z0-9]+/gi, '_').slice(0, 60)}.pdf`);
    } catch (cause) {
      if (!signal.aborted) setDossierError(cause instanceof Error ? cause.message : 'The client PDF could not be prepared.');
    } finally {
      if (dossierRequest.current === controller) {
        dossierRequest.current = null;
        setDossierBusy(false);
      }
    }
  }

  return (
    <div className={styles.drawerBackdrop}>
      <div className={styles.drawerPanel}>
        <button type="button" className={styles.closeDrawerBtn} onClick={() => navigate('/dashboard/clients')} aria-label="Close" title="Close">
          <X className="size-4" aria-hidden="true" />
        </button>

        {!client ? (
          <div className={styles.wrap}>
            {register.isLoading ? <p className={styles.emptyMsg}>Loading client register…</p> : !clients ? (
              <div role="alert" className={styles.emptyMsg}>The client register could not be verified. <button type="button" className="underline" disabled={register.isFetching} onClick={() => void register.refetch()}>Retry register</button></div>
            ) : choices.length ? (
              <div role="alert" className={styles.emptyMsg}>
                <p>This older link does not identify one client safely. Select the exact lead record.</p>
                {choices.map((choice) => {
                  const lead = leads?.find(l => l.id === choice.leadIds[0]);
                  return <button className={styles.dossierBtn} key={choice.leadIds[0]} type="button"
                    onClick={() => navigate(directoryClientPath(choice.leadIds[0]))}>
                    {choice.name} · {lead?.clientNo ?? choice.leadIds[0]} · {choice.contact || 'Contact not recorded'}
                  </button>;
                })}
              </div>
            ) : <p className={styles.emptyMsg}>Client not found.</p>}
          </div>
        ) : (
          <div className={styles.wrap}>
            <div className={styles.head}>
              <span className={styles.avatar}>{initials(client.name)}</span>
              <div>
                <div className={styles.eyebrow}>Customer 360</div>
                <div className={styles.name}>{client.name}</div>
                <div className={styles.meta}>{directoryPersonKey(client.name, client.contact) ? client.contact :
                  `Contact unverified · Lead ${clientLeads[0]?.clientNo ?? client.leadIds[0]}`}</div>
              </div>
            </div>
            <button type="button" className={styles.dossierBtn} onClick={() => void downloadDossier()}
              disabled={dossierBusy || relatedLoading || !!relatedError || !related || !config || clientLeads.length !== client.leadIds.length}>
              <Download size={16} aria-hidden="true" />
              {dossierBusy ? 'Preparing client record…' : 'Download complete client record (PDF)'}
            </button>
            <p className={styles.dossierHint}>Includes linked records and available source PDFs. Missing evidence is listed in the document.</p>
            {dossierError && <p className={styles.receiptError} role="alert">{dossierError}</p>}

            <div className={styles.statsRow}>
              <div className={styles.statCard}>
                <div className={styles.statLabel}>Total value</div>
                <div className={styles.statValue}>{ghs(client.totalValue)}</div>
              </div>
              <div className={styles.statCard}>
                <div className={styles.statLabel}>Paid</div>
                <div className={styles.statValue}>{ghs(client.totalPaid)}</div>
              </div>
              <div className={styles.statCard}>
                <div className={styles.statLabel}>Balance</div>
                <div className={styles.statValue}>{ghs(Math.max(client.totalValue - client.totalPaid, 0))}</div>
              </div>
            </div>

            {!relatedLoading && !relatedError && ledgerGaps.length > 0 && (
              <div className={styles.ledgerWarning} role="note">
                <strong>Payment balance needs review</strong>
                <p>Review any difference between approved payment entries and the recorded paid balance. Check the source records before changing a balance or issuing a new receipt.</p>
                {ledgerGaps.map((gap) => (
                  <div className={styles.ledgerGap} key={gap.leadId}>
                    <span>{gap.plotType}: entries {gap.approvedTotal == null ? "unverified" : ghs(gap.approvedTotal)} · recorded {ghs(gap.recordedTotal)}</span>
                    <button type="button" onClick={() => navigate(`/dashboard/pipeline/${gap.leadId}`)}>Review lead</button>
                  </div>
                ))}
                {profile?.role === 'manager' && <button type="button" className={styles.ledgerCheckLink} onClick={() => navigate('/dashboard/data-check')}>Open Data Check</button>}
              </div>
            )}
            {relatedError && <div className={styles.receiptError} role="alert">The complete client history could not be verified. <button type="button" className="underline" disabled={relatedFetching} onClick={() => void retryRelated()}>Retry client records</button></div>}
            {!relatedError && <ClientJourney events={related ? journey : []} loading={relatedLoading} />}

            <Section title="Leads" count={clientLeads.length} icon="briefcase2">
              {clientLeads.length === 0 && <EmptyRow text="No leads on file." />}
              {clientLeads.map((l) => (
                <button type="button" key={l.id} className={styles.row} onClick={() => navigate(`/dashboard/pipeline/${l.id}`)}>
                  <div className={styles.rowMain}>
                    <div className={styles.rowTitle}>
                      {l.plotType}
                      {qtyOfType(l.plotType, l.noPlots) > 1 ? ` ×${qtyOfType(l.plotType, l.noPlots)}` : ''}
                    </div>
                    <div className={styles.rowSub}>
                      {l.clientNo ?? l.id} · {l.date}
                      {/* Real gap caught live: this lead's own siteVisit
                          flag (set on the lead record itself, e.g. via
                          Pipeline Detail) is a different thing from a
                          real SiteVisit appointment record (the "Site
                          visits" section below, matching Master Spec
                          17.2's own "visits" domain) -- a lead can be
                          flagged as visited with no formal SiteVisit row
                          on file yet. Surfacing it here too so it isn't
                          invisible in Customer 360 just because the two
                          don't sync to each other (a separate, real
                          cross-app-sync item, not this). */}
                      {l.siteVisit === 'Yes' ? ' · Site visited' : ''}
                    </div>
                  </div>
                  <div className={styles.rowRight}>
                    <div className={styles.rowValue}>{ghs(l.grandTotal)}</div>
                    <StageBadge stage={l.stage} />
                  </div>
                </button>
              ))}
            </Section>

            <LeadConversationTimeline leads={clientLeads.map((lead) => ({ id: lead.id, label: lead.plotType || lead.name }))} />

            {related && <>
            <Section title="Payments" count={payments.length} icon="wallet">
              {payments.length === 0 && <EmptyRow text="No payments logged yet." />}
              {payments.map((p) => {
                const approved = describePaymentStatus(p.status).isApproved;
                const lead = clientLeads.find((item) => item.id === p.leadId);
                return (
                  <div key={p.id} className={`${styles.rowStatic} ${styles.paymentRow}`}>
                    <div className={styles.rowMain}>
                      <div className={styles.rowTitle}>{ghs(p.amount)}</div>
                      <div className={styles.rowSub}>
                        {fmtLongDate(p.date)}
                        {p.paymentMethod ? ` · ${p.paymentMethod}` : ''}
                        {p.receiptNumber ? ` · ${p.receiptNumber}` : ''}
                      </div>
                    </div>
                    <div className={styles.paymentRight}>
                      <PaymentStatusChip status={p.status} />
                      {p.receiptProofPath && <button type="button" className={styles.receiptLink}
                        onClick={async () => {
                          setProofError(null);
                          const proofTab = window.open('about:blank', '_blank');
                          if (!proofTab) { setProofError('Allow this site to open the proof.'); return; }
                          proofTab.opener = null;
                          const { data, error } = await requireSupabase().storage
                            .from('payment-proofs').createSignedUrl(p.receiptProofPath!, 120);
                          if (error || !data?.signedUrl) {
                            proofTab.close();
                            setProofError('The client payment proof could not be opened.');
                            return;
                          }
                          proofTab.location.href = data.signedUrl;
                        }}>Open client's original payment proof</button>}
                      {approved && lead && (
                        <div className={styles.paymentActions}>
                          <button
                            type="button"
                            className={styles.receiptAction}
                            onClick={() => downloadReceipt.mutate({ payment: p, lead })}
                            disabled={downloadReceipt.isPending}
                            aria-label={`Download receipt${p.receiptNumber ? ` ${p.receiptNumber}` : ''}`}
                            title="Download receipt PDF"
                          >
                            <Download size={15} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className={styles.receiptAction}
                            onClick={() => void shareReceipt(p.id, lead.id).catch(() => setCopiedReceiptId(null))}
                            disabled={issueReceiptLink.isPending}
                            aria-label={copiedReceiptId === p.id ? 'Receipt link copied' : 'Copy secure receipt link'}
                            title={copiedReceiptId === p.id ? 'Receipt link copied' : 'Copy secure receipt link'}
                          >
                            {copiedReceiptId === p.id ? <Check size={15} aria-hidden="true" /> : <Link2 size={15} aria-hidden="true" />}
                          </button>
                        </div>
                      )}
                      {approved && receiptLinks[p.id] && (
                        <a className={styles.receiptLink} href={receiptLinks[p.id]} target="_blank" rel="noreferrer">
                          Open receipt
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
              {proofError && <div className={styles.receiptError} role="alert">{proofError}</div>}
              {(downloadReceipt.error || issueReceiptLink.error) && (
                <div className={styles.receiptError} role="alert">
                  {downloadReceipt.error?.message ?? issueReceiptLink.error?.message ?? 'The receipt could not be prepared. Please try again.'}
                </div>
              )}
            </Section>

            <Section title="Site visits" count={siteVisits.length} icon="pin">
              {siteVisits.length === 0 && clientLeads.some((lead) => lead.siteVisit?.trim().toLowerCase() === "yes") && (
                <div className={styles.visitGap} role="note">
                  <div className={styles.visitGapTitle}>Pipeline marked this client as “Site visited”</div>
                  <div className={styles.visitGapText}>
                    There is no submitted site-visit form linked to this client yet. The pipeline flag is not a substitute for the staff visit record.
                  </div>
                  {clientLeads.filter((lead) => lead.siteVisit?.trim().toLowerCase() === "yes").map((lead) => (
                    <button key={lead.id} type="button" className={styles.visitGapButton} onClick={() => navigate(`/dashboard/pipeline/${lead.id}`)}>
                      Review {lead.plotType} lead
                    </button>
                  ))}
                </div>
              )}
              {siteVisits.length === 0 && <EmptyRow text="No submitted site-visit forms are linked to this client." />}
              {siteVisits.map((visit) => (
                <SiteVisitRecord key={visit.id} visit={visit} />
              ))}
            </Section>

            <Section title="Allocations" count={allocations.length} icon="building">
              {allocations.length === 0 && <EmptyRow text="No allocation requests." />}
              {allocations.map((a) => (
                <div key={a.id} className={styles.rowStatic}>
                  <div className={styles.rowMain}>
                    <div className={styles.rowTitle}>{a.plotNumber || 'Plot not yet picked'}</div>
                    <div className={styles.rowSub}>{fmtLongDate(a.createdAt)}</div>
                  </div>
                  <StatusChip tone={a.status === 'Allocated' ? 'ok' : a.status === 'Awaiting Authorization' ? 'warn' : 'muted'}>{a.status}</StatusChip>
                </div>
              ))}
            </Section>

            <Section title="Contracts" count={contractGenerations.length + metadataOnlyContracts.length + contractRequests.filter((r) => r.status === 'pending').length} icon="document">
              {relatedLoading ? (
                <EmptyRow text="Loading contract records…" />
              ) : contractGenerations.length === 0 && metadataOnlyContracts.length === 0 && !contractRequests.some((r) => r.status === 'pending') ? (
                <EmptyRow text="No contracts on file." />
              ) : (
                <>
                  {contractGenerations.map((generation) => (
                    <div key={`generation-${generation.id}`} className={styles.rowStatic}>
                      <div className={styles.rowMain}>
                        <div className={styles.rowTitle}>Contract of Sale{generation.versionNumberSnapshot != null ? ` · v${generation.versionNumberSnapshot}` : ''}</div>
                        <div className={styles.rowSub}>Generated {fmtLongDate(generation.generatedAt)} · {generation.generatedByName}</div>
                      </div>
                      <ContractPdfAction generation={generation} />
                    </div>
                  ))}
                  {metadataOnlyContracts.map((contract) => (
                    <div key={`metadata-${contract.id}`} className={styles.rowStatic}>
                      <div className={styles.rowMain}>
                        <div className={styles.rowTitle}>Contract of Sale record</div>
                        <div className={styles.rowSub}>Generated {fmtLongDate(contract.createdAt)} · PDF is not stored in this record</div>
                      </div>
                      <StatusChip tone="muted">record only</StatusChip>
                    </div>
                  ))}
                  {contractRequests
                    .filter((request) => request.status === 'pending')
                    .map((request) => (
                      <div key={`request-${request.id}`} className={styles.rowStatic}>
                        <div className={styles.rowMain}>
                          <div className={styles.rowTitle}>Contract request</div>
                          <div className={styles.rowSub}>Requested {fmtLongDate(request.createdAt)}</div>
                        </div>
                        <StatusChip tone="warn">pending</StatusChip>
                      </div>
                    ))}
                </>
              )}
            </Section>

            <Section title="Complaints" count={complaints.length} icon="warning">
              {complaints.length === 0 && <EmptyRow text="No complaints on file." />}
              {complaints.map((co) => (
                <div key={co.id} className={styles.rowStatic}>
                  <div className={styles.rowMain}>
                    <div className={styles.rowTitle}>{co.category || 'Complaint'}</div>
                    <div className={styles.rowSub}>{fmtLongDate(co.createdAt)}</div>
                  </div>
                  <StatusChip tone={co.status === 'resolved' ? 'ok' : co.status === 'open' ? 'warn' : 'muted'}>{co.status}</StatusChip>
                </div>
              ))}
            </Section>

            </>}

            {/* Mobile has no visible closeDrawerBtn (desktop-only) -- same
                real back affordance Pipeline's own detail screen gives
                mobile users, at the bottom of the content. */}
            <button type="button" className={styles.backBtn} onClick={() => navigate('/dashboard/clients')}>
              <ArrowLeft className="size-4" aria-hidden="true" /> Back
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function SiteVisitRecord({ visit }: { visit: SiteVisit }) {
  const fields = siteVisitFormFields(visit);
  const summary = [fmtLongDate(visit.visitDate), visit.visitTime, visit.plot ? `Plot: ${visit.plot}` : null].filter(Boolean).join(" · ");
  const status = visit.status || "Status not recorded";
  const statusTone = status.toLowerCase() === "completed" ? "ok" : status.toLowerCase() === "cancelled" ? "dgr" : "muted";
  const attribution = [
    visit.agentName ? `Recorded by ${visit.agentName}` : null,
    visit.createdAt ? `Entered ${fmtLongDate(visit.createdAt)}` : null,
  ].filter(Boolean).join(" · ");

  return (
    <details className={styles.visitRecord}>
      <summary className={styles.visitSummary}>
        <div className={styles.rowMain}>
          <div className={styles.rowTitle}>{visit.site || "Site visit"}</div>
          <div className={styles.rowSub}>{summary || "Visit date not recorded"}</div>
        </div>
        <StatusChip tone={statusTone}>{status}</StatusChip>
      </summary>
      <div className={styles.visitBody}>
        <div className={styles.visitAttribution}>{attribution || "Visit record"}</div>
        {fields.length === 0 ? (
          <div className={styles.visitNoFields}>No additional form answers were saved.</div>
        ) : (
          <dl className={styles.visitFormGrid}>
            {fields.map(([label, value]) => (
              <div key={label} className={styles.visitFormField}>
                <dt className={styles.visitFormLabel}>{label}</dt>
                <dd className={styles.visitFormValue}>{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {visit.previousVisitDate && (
          <div className={styles.visitHistory}>Rescheduled from {fmtLongDate(visit.previousVisitDate)}</div>
        )}
        {visit.cancellationReason && (
          <div className={styles.visitHistory}>Cancellation reason: {visit.cancellationReason}</div>
        )}
      </div>
    </details>
  );
}

function siteVisitFormFields(visit: SiteVisit): Array<[string, string]> {
  const submitted: Array<[string, string | number | null | undefined]> = [
    ["Client name", visit.name],
    ["Contact", visit.contact],
    ["Plot interest", visit.plot],
    ["People attending", visit.people],
    ["Transport", visit.transport],
    ["Pickup point", visit.pickup],
    ["Place of work", visit.placeOfWork],
    ["Position", visit.position],
    ["Nationality", visit.nationality],
    ["Purpose of visit", visit.purpose],
    ["Discussion so far", visit.discussionSoFar],
    ["Key understanding", visit.keyUnderstanding],
    ["Feedback after visit", visit.feedbackAfter],
    ["Next steps", visit.keyNextSteps],
    ["Lead source", visit.source],
    ["Accompanied by", visit.accompanied],
    ["Additional notes", visit.notes],
  ];

  return submitted.reduce<Array<[string, string]>>((result, [label, value]) => {
    if (value === null || value === undefined) return result;
    const normalized = String(value).trim();
    if (normalized) result.push([label, normalized]);
    return result;
  }, []);
}

function Section({ title, count, icon, children }: { title: string; count: number; icon: IconName; children: React.ReactNode }) {
  return (
    <div className={styles.section}>
      <div className={styles.sectionHead}>
        <span className={styles.sectionIcon}>
          <Icon name={icon} size={15} />
        </span>
        <span className={styles.sectionTitle}>{title}</span>
        <span className={styles.sectionCount}>{count}</span>
      </div>
      <div className={styles.sectionBody}>{children}</div>
    </div>
  );
}

function EmptyRow({ text }: { text: string }) {
  return <div className={styles.emptyRow}>{text}</div>;
}

function PaymentStatusChip({ status }: { status?: string }) {
  const payment = describePaymentStatus(status);
  const tone = payment.isApproved ? 'ok' : payment.status === 'needs_correction' ? 'dgr'
    : payment.status === 'voided' || payment.status === 'unknown' ? 'muted' : 'warn';
  return <StatusChip tone={tone}>{payment.label}</StatusChip>;
}


