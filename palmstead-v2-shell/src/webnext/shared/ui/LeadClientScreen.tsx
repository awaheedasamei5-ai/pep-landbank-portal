"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { requireSupabase } from "@/lib/supabase.client";
import { useNavigate, useParams } from "react-router";
import { ArrowLeft, Banknote, ClipboardList, FileText, LayoutDashboard, MapPin, MessagesSquare, Phone } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { collectionCoverage, formatPipelineAmount } from "../../features/pipeline/lib/pipelineOverviewPresentation";
import { qtyOfType } from "../../features/pipeline/lib/pipelineLogic";
import { useConfig } from "../../features/manager/hooks/useConfigSettings";
import type { LeadWorkspace } from "../../features/pipeline/lib/pipelineWorkspace";
import { useLead } from "../../features/pipeline/hooks/useLead";
import { useCanManageCompanyLeads } from "../../features/company-leads/hooks/useCompanyLeads";
import { usePayments } from "../../features/pipeline/hooks/usePayments";
import { ClientDossierDialog } from "../../features/pipeline/components/ClientDossierDialog";
import { useSessionStore } from "../../auth/useSessionStore";
import { privateQuotationArchiveEnabled, canUsePrivateQuotationPilot } from "../../features/quotation/lib/privateQuotationArchive";
import { MixedQuoteProposals } from "../../features/quotation/screens/MixedQuoteProposals";
import { SaveLeadQuotationOriginal } from "../../features/quotation/screens/SaveLeadQuotationOriginal";
import { StageBadge } from "../../features/pipeline/components/StageBadge";
import { LeadConversationTimeline } from "../../features/pipeline/components/LeadConversationTimeline";
import {
  ActivitySection,
  AllocationEligibilitySection,
  AuditTrailSection,
  ClientSection,
  ComplaintsSection,
  CostAttributionSection,
  DangerZoneSection,
  DepositScheduleSection,
  DocumentationSection,
  EnquiriesSection,
  FollowUpSection,
  LeadDetailsSection,
  NotesSection,
  PaymentHistorySection,
  PlotPricingSection,
  SiteVisitsSection,
} from "../../features/pipeline/screens/PipelineDetailScreen";
import { ContractStatusSection } from "./ContractStatusSection";
import pipelineStyles from "../../features/pipeline/screens/PipelineDetailScreen.module.css";
import styles from "./LeadClientScreen.module.css";

function initialsOf(name: string): string {
  return name.trim().split(/\s+/u).slice(0, 2).map((word) => Array.from(word)[0]).join("").toLocaleUpperCase() || "?";
}

type Section = "overview" | "conversations" | "payments" | "visits" | "contract" | "activity";

const sections = [
  { id: "overview", label: "Overview", Icon: LayoutDashboard },
  { id: "conversations", label: "Conversations", Icon: MessagesSquare },
  { id: "payments", label: "Payments", Icon: Banknote },
  { id: "visits", label: "Visits & allocation", Icon: MapPin },
  { id: "contract", label: "Documents", Icon: FileText },
  { id: "activity", label: "Activity & notes", Icon: ClipboardList },
] as const;

function WorkspaceFrame({ titleId, onBack, children, panelRef }: {
  titleId: string;
  onBack: () => void;
  children: ReactNode;
  panelRef: React.RefObject<HTMLElement | null>;
}) {
  return (
    <section ref={panelRef} aria-labelledby={titleId} className={styles.panel}>
      <div className={styles.toolbar}>
        <button type="button" className={styles.back} onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
          Back to leads
        </button>
        <span className={styles.workspaceLabel}>Client workspace</span>
      </div>
      <div className={styles.content}>{children}</div>
    </section>
  );
}

/** Shared client workspace; the caller retains its own route and data scope. */
export function LeadClientScreen({ backHref, workspace, eyebrow = "Client" }: { backHref: string; workspace: LeadWorkspace; eyebrow?: string }) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data: lead, isPending, isFetchedAfterMount, isFetching, isError, refetch } = useLead(id ?? "", workspace);
  const verifiedLead = isFetchedAfterMount && !isError && lead?.id === id ? lead : null;
  const { data: config } = useConfig();
  const canManageCompanyLeads = useCanManageCompanyLeads();
  const role = useSessionStore((state) => state.profile?.role);
  const quotationArchiver = useSessionStore((state) =>
    privateQuotationArchiveEnabled && !state.demoMode && state.profile?.active && state.profile.role === "manager" ? state.profile.key : null);
  const [selection, setSelection] = useState<{ leadId: string | undefined; section: Section }>({ leadId: id, section: "overview" });
  if (selection.leadId !== id) setSelection({ leadId: id, section: "overview" });
  const selectedSection = selection.leadId === id ? selection.section : "overview";
  const { data: quotationPilotAllowed } = useQuery({
    queryKey: ["quotation-pilot", quotationArchiver, verifiedLead?.id],
    enabled: Boolean(quotationArchiver && verifiedLead?.id && selectedSection === "contract"),
    queryFn: ({ signal }) => canUsePrivateQuotationPilot(requireSupabase(), verifiedLead!.id, signal),
    retry: false,
    gcTime: 0,
  });
  const sharedReadOnly = verifiedLead?.agent === "company" && !canManageCompanyLeads;
  // Overview and Conversations need only the record snapshot/history. An
  // individual ledger is fetched when a section actually consumes it.
  const needsPayments = !sharedReadOnly && (
    selectedSection === "payments" || selectedSection === "visits" || (selectedSection === "activity" && role === "manager")
  );
  const ledger = usePayments(needsPayments ? verifiedLead?.id ?? "" : "");

  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
    if (!window.matchMedia("(min-width: 1024px)").matches) {
      // This detail replaces a scrolled register on smaller screens.
      // Its own Back/PDF actions must start below the fixed app header.
      panel.current?.closest("[data-mobile-portal-scroll]")?.scrollTo({ top: 0, behavior: "instant" });
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }, [id]);
  const visibleId = verifiedLead?.id;
  useEffect(() => {
    if (!visibleId) return;
    const active = document.activeElement;
    if (active === document.body || active instanceof HTMLElement && active.dataset.clientEntry) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [visibleId]);

  // Do not navigate via raw history: a direct link or a later visit from
  // another app must still return to this workspace's own register.
  const goBack = () => navigate(backHref, { replace: true });
  if (!verifiedLead) {
    const loading = isPending || (!isFetchedAfterMount && isFetching);
    return (
      <WorkspaceFrame titleId={titleId} onBack={goBack} panelRef={panel}>
        <div className={styles.message}>
          <p className={styles.eyebrow}>{eyebrow}</p>
          <h1 id={titleId}>{loading ? "Opening client record" : isError ? "Client record unavailable" : "Lead not found"}</h1>
          {loading && <p role="status">Loading…</p>}
          {isError && <div role="alert"><p>Could not load this client.</p><button type="button" className={styles.back} onClick={() => { void refetch(); }}>Retry</button></div>}
        </div>
      </WorkspaceFrame>
    );
  }

  const leadPayments = (ledger.data ?? []).filter((p) => p.leadId === verifiedLead.id).sort((a, b) => b.date.localeCompare(a.date));
  const balance = Math.max(verifiedLead.grandTotal - verifiedLead.amtPaid, 0);
  const coverage = collectionCoverage(verifiedLead.amtPaid, verifiedLead.grandTotal);
  const quantity = qtyOfType(verifiedLead.plotType, verifiedLead.noPlots);
  const ledgerStatus = ledger.isError ? (
    <div role="alert"><p>Could not load payments.</p><button type="button" className={styles.back} onClick={() => { void ledger.refetch(); }}>Retry payments</button></div>
  ) : <p role="status">Loading payments…</p>;

  return (
    <WorkspaceFrame titleId={titleId} onBack={goBack} panelRef={panel}>
      <header className={styles.identity}>
        <span className={styles.avatar} aria-hidden="true">{initialsOf(verifiedLead.name)}</span>
        <div className={styles.identityText}>
          <p className={styles.eyebrow}>{eyebrow}</p>
          <h1 ref={heading} id={titleId} className={styles.name} tabIndex={-1}>{verifiedLead.name}</h1>
          <div className={styles.metadata}>
            {verifiedLead.contact && <span><Phone aria-hidden="true" />{verifiedLead.contact}</span>}
            {verifiedLead.plotType && <span>{verifiedLead.plotType}{quantity > 1 ? ` ×${quantity}` : ""}</span>}
            <StageBadge stage={verifiedLead.stage} />
          </div>
        </div>
        {!sharedReadOnly && (verifiedLead.agent !== "company" || role === "manager") && (
          <div className={styles.documentAction}>
            <ClientDossierDialog key={verifiedLead.id} leadId={verifiedLead.id} />
          </div>
        )}
      </header>

      <section className={styles.finances} aria-label="Payment at a glance">
        <div className={styles.balanceTop}>
          <dl className={styles.balance}>
            <dt>Balance remaining</dt>
            <dd>GHS {formatPipelineAmount(balance)}</dd>
          </dl>
          {coverage && <div className={styles.coverage}>{coverage.label} collected</div>}
        </div>
        {coverage && <div className={styles.balanceTrack} aria-hidden="true"><div className={styles.balanceFill} style={{ transform: `scaleX(${coverage.fraction})` }} /></div>}
        <dl className={styles.financesMeta}>
          <div><dt>Pipeline value</dt><dd>GHS {formatPipelineAmount(verifiedLead.grandTotal)}</dd></div>
          <div><dt>Collected</dt><dd>GHS {formatPipelineAmount(verifiedLead.amtPaid)}</dd></div>
        </dl>
      </section>

      <Tabs key={verifiedLead.id} value={selectedSection} onValueChange={(section) => {
          const value = sections.find((item) => item.id === section)?.id;
          if (value) setSelection({ leadId: verifiedLead.id, section: value });
        }} activationMode="manual" className={styles.tabs}>
        <TabsList aria-label="Client record sections" className={styles.tabsList}>
          {sections.map(({ id: section, label, Icon }) => (
            <TabsTrigger key={section} value={section} className={styles.tab}><Icon aria-hidden="true" />{label}</TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="overview" className={styles.tabPanel}>
          {sharedReadOnly ? (
            <div className={pipelineStyles.section}>
              <h2 className={pipelineStyles.sectionTitle}>Shared company lead</h2>
              <p className={pipelineStyles.emptyMsg}>You can review this lead, log calls, and book site visits. Management controls changes to its shared record.</p>
              <div className={pipelineStyles.readRow}><span className={pipelineStyles.readLabel}>Contact</span><span>{verifiedLead.contact || "—"}</span></div>
              <div className={pipelineStyles.readRow}><span className={pipelineStyles.readLabel}>Source</span><span>{verifiedLead.leadSource || "—"}</span></div>
              <div className={pipelineStyles.readRow}><span className={pipelineStyles.readLabel}>Plot</span><span>{verifiedLead.plotType} ×{verifiedLead.noPlots}</span></div>
              <div className={pipelineStyles.readRow}><span className={pipelineStyles.readLabel}>Next step</span><span>{verifiedLead.nextAction || "—"}</span></div>
            </div>
          ) : (
            <>
              <ClientSection key={verifiedLead.id} lead={verifiedLead} verifying={isFetching} verificationFailed={isError} retry={() => { void refetch(); }} />
              <LeadDetailsSection lead={verifiedLead} />
              {config && <PlotPricingSection lead={verifiedLead} config={config} />}
              <FollowUpSection lead={verifiedLead} />
            </>
          )}
          {!sharedReadOnly && <DangerZoneSection lead={verifiedLead} onDeleted={() => navigate(backHref)} />}
        </TabsContent>

        <TabsContent value="conversations" className={styles.tabPanel}>
          <LeadConversationTimeline leads={[{ id: verifiedLead.id, label: verifiedLead.name }]} legacyNotes={verifiedLead.notes} canRecord={!sharedReadOnly} />
        </TabsContent>

        <TabsContent value="payments" className={styles.tabPanel}>
          {!sharedReadOnly && (ledger.isSuccess ? (
            <>
              {config && <DepositScheduleSection lead={verifiedLead} config={config} payments={leadPayments} />}
              <PaymentHistorySection lead={verifiedLead} payments={leadPayments} />
            </>
          ) : ledgerStatus)}
          {sharedReadOnly && <div className={pipelineStyles.section}><h2 className={pipelineStyles.sectionTitle}>Payment summary</h2><div className={pipelineStyles.readRow}><span className={pipelineStyles.readLabel}>Collected</span><span>GHS {formatPipelineAmount(verifiedLead.amtPaid)}</span></div><div className={pipelineStyles.readRow}><span className={pipelineStyles.readLabel}>Balance remaining</span><span>GHS {formatPipelineAmount(balance)}</span></div></div>}
        </TabsContent>

        <TabsContent value="visits" className={styles.tabPanel}>
          <SiteVisitsSection lead={verifiedLead} />
          {!sharedReadOnly && config && (ledger.isSuccess
            ? <AllocationEligibilitySection lead={verifiedLead} config={config} payments={leadPayments} />
            : ledgerStatus)}
        </TabsContent>

        <TabsContent value="contract" className={styles.tabPanel}>
          <MixedQuoteProposals leadId={verifiedLead.id} owner={verifiedLead.agent} />
          {sharedReadOnly ? (
            <div className={pipelineStyles.section}><h2 className={pipelineStyles.sectionTitle}>Contract of Sale</h2><p className={pipelineStyles.emptyMsg}>Management handles contract changes for shared company leads.</p></div>
          ) : (
            <>
              <ContractStatusSection lead={verifiedLead} />
              <DocumentationSection lead={verifiedLead} />
              {quotationArchiver && quotationPilotAllowed && config && <SaveLeadQuotationOriginal
                key={JSON.stringify([quotationArchiver, verifiedLead.id, verifiedLead.agent, verifiedLead.version])}
                lead={verifiedLead}
                config={config}
              />}
            </>
          )}
        </TabsContent>

        <TabsContent value="activity" className={styles.tabPanel}>
          <ActivitySection lead={verifiedLead} />
          <CostAttributionSection lead={verifiedLead} />
          {!sharedReadOnly && <ComplaintsSection lead={verifiedLead} />}
          {!sharedReadOnly && <EnquiriesSection lead={verifiedLead} />}
          {!sharedReadOnly && <NotesSection lead={verifiedLead} />}
          {role === "manager" && (ledger.isSuccess
            ? <AuditTrailSection leadId={verifiedLead.id} paymentIds={leadPayments.map((p) => p.id)} />
            : ledgerStatus)}
        </TabsContent>
      </Tabs>
    </WorkspaceFrame>
  );
}
