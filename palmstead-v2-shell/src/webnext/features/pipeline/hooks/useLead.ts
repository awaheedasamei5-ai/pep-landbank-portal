"use client";

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateHomeLeadViews } from '../../dashboard/lib/invalidateHomeLeadViews';
import { getDataSource } from '../../../data/source';
import { readForLeadIds, sortedIds } from '../../../shared/lib/scopedEngagementRead';
import { useSessionStore } from '../../../auth/useSessionStore';
import type { Lead, LeadUpdate } from '../../../types/domain';

import { createPipelineLeadIntent } from '../lib/pipelineLeadIntent';
import { invalidateLeadRegisters } from '../lib/invalidateLeadRegisters';
import { readWorkspaceLead, type LeadWorkspace, type PipelineViewer } from '../lib/pipelineWorkspace';

const exactLeadIntent = createPipelineLeadIntent<Lead | null>();

function leadKey(profile: PipelineViewer | null, workspace: LeadWorkspace, id: string, demoMode: boolean) {
  return ['lead', profile?.key, profile?.role, workspace, id, demoMode] as const;
}

function readExactLead(profile: PipelineViewer, workspace: LeadWorkspace, id: string, demoMode: boolean) {
  return readWorkspaceLead((leadId, owner) => getDataSource(demoMode).leads.getVisible(leadId, owner), id, workspace, profile);
}

/** Overlap the exact authorized record read with the route fetch after a user click only. */
export function useBeginClientOpen(workspace: 'pipeline' | 'company') {
  const qc = useQueryClient();
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  return (id: string) => {
    if (!profile?.key || profile.active === false || !id) return;
    const key = leadKey(profile, workspace, id, demoMode);
    if (qc.isFetching({ queryKey: key, exact: true })) return;
    exactLeadIntent.begin(qc, profile, JSON.stringify(key), () => readExactLead(profile, workspace, id, demoMode));
  };
}

// Scope the actual query as well as the UI. A staff profile with rights in
// Company Leads (or an operational app) must never widen My Pipeline.
export function useLead(id: string, workspace: LeadWorkspace = 'authorized-record') {
  const qc = useQueryClient();
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const key = leadKey(profile, workspace, id, demoMode);
  return useQuery({
    queryKey: key,
    enabled: !!profile?.key && !!id,
    refetchOnMount: 'always',
    retry: false,
    // Still a new read for this opening; never show a previously cached
    // register/detail row in place of the exact server-verified record.
    queryFn: () => (profile?.active !== false && profile ? exactLeadIntent.take(qc, profile, JSON.stringify(key)) : undefined)
      ?? readExactLead(profile!, workspace, id, demoMode),
  });
}

// Real gate on the accompanying "Documentation & allocation" accordion
// section (canViewClientDatabase() in index.html) -- manager or elias/
// emmanuel/elizabeth only, same allowlist update_lead_doc_stage's RPC
// itself enforces server-side.
export function useCanViewDocStage(): boolean {
  const profile = useSessionStore((s) => s.profile);
  return !!profile && (profile.role === 'manager' || ['elias', 'emmanuel', 'elizabeth'].includes(profile.key));
}

export function useUpdateLead() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: LeadUpdate }) => getDataSource(demoMode).leads.update(id, patch),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['lead'] });
      void invalidateHomeLeadViews(qc);
      void invalidateLeadRegisters(qc);
    },
  });
}

// Bulk-safe reassignment (My Pipeline's "Assign" bulk action, Master Spec
// Section 4.1) -- real leads.assign() RPC-free UPDATE, already existed
// for other call sites (Company Leads), just needed a hook wrapper here.
export function useAssignLead() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, agentKey }: { id: string; agentKey: string }) => getDataSource(demoMode).leads.assign(id, agentKey),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['lead'] });
      void invalidateHomeLeadViews(qc);
      void invalidateLeadRegisters(qc);
    },
  });
}

export function useUpdateLeadDocStage() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, stage }: { id: string; stage: string }) => getDataSource(demoMode).leads.updateDocStage(id, stage),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lead'] }),
  });
}

// Master Spec Section 4.5: the reason chosen in the danger-zone UI is now
// actually sent through and persisted, not discarded.
export function useDeleteLead() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => getDataSource(demoMode).leads.remove(id, reason, profile?.key ?? '', profile?.name ?? ''),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['lead'] });
      void invalidateHomeLeadViews(qc);
      void invalidateLeadRegisters(qc);
      qc.invalidateQueries({ queryKey: ['leadsArchived'] });
      qc.invalidateQueries({ queryKey: ['auditForLead'] });
    },
  });
}

// 2026-10-08: "Delete pipeline" -- see removeAllForAgent's own comment in
// data/source.ts for why this isn't the real V1 hard-DELETE ported as-is.
export function useDeleteFullPipeline() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ agentKey, reason }: { agentKey: string; reason: string }) =>
      getDataSource(demoMode).leads.removeAllForAgent(agentKey, reason, profile?.key ?? '', profile?.name ?? ''),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['lead'] });
      void invalidateHomeLeadViews(qc);
      void invalidateLeadRegisters(qc);
      qc.invalidateQueries({ queryKey: ['leadsArchived'] });
      qc.invalidateQueries({ queryKey: ['plots'] });
      qc.invalidateQueries({ queryKey: ['allocationRequests'] });
    },
  });
}

// Manager-only view (real RLS -- see leads_sel's own comment).
export function useArchivedLeads() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  return useQuery({
    queryKey: ['leadsArchived', profile?.key, profile?.role, demoMode],
    enabled: profile?.role === 'manager' && profile.active !== false,
    refetchOnMount: 'always',
    queryFn: () => getDataSource(demoMode).leads.listArchived(),
  });
}

export function useRestoreLead() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => getDataSource(demoMode).leads.restore(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['lead'] });
      void invalidateHomeLeadViews(qc);
      void invalidateLeadRegisters(qc);
      qc.invalidateQueries({ queryKey: ['leadsArchived'] });
    },
  });
}

// Master Spec Section 4's lead-record sections: Site Visits (real FK,
// see SiteVisit.leadId's own comment), a combined Activity timeline
// (real activity_log.lead_id FK), and a manager-only Audit trail (merges
// audit_events for the lead itself with events for its own payments --
// two queries, since RLS/entity_type doesn't let one request span both).
export function useSiteVisitsForLead(leadId: string) {
  const viewer = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  return useQuery({ queryKey: ['siteVisitsForLead', leadId, viewer?.key, viewer?.role, demoMode], enabled: !!leadId && !!viewer?.key, queryFn: () => getDataSource(demoMode).siteVisits.listForLead(leadId) });
}

export function useActivityForLead(leadId: string) {
  const viewer = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  return useQuery({
    queryKey: ['activityForLead', leadId, viewer?.key, viewer?.role, demoMode],
    enabled: !!leadId && !!viewer?.key,
    // PostgREST already retries eligible individual GETs. Do not replay the
    // entire history after a later page fails; the Activity section offers
    // an explicit Retry that starts a new complete, verified read.
    retry: false,
    queryFn: ({ signal }) => getDataSource(demoMode).activityLog.listForLead(leadId, signal),
  });
}

// docs/plans/41-complete-system-findings-and-phased-fix-plan.md Phase 4
// (C2.2) -- surfaces Complaints/Enquiries on the lead they're linked to via
// their real lead_id FK (added Phase 3). Same query-key-per-lead shape as
// useSiteVisitsForLead/useActivityForLead above.
export function useComplaintsForLead(leadId: string) {
  const viewer = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  return useQuery({ queryKey: ['complaintsForLead', leadId, viewer?.key, viewer?.role, demoMode], enabled: !!leadId && !!viewer?.key, queryFn: () => getDataSource(demoMode).complaints.listForLead(leadId) });
}

export function useEnquiriesForLead(leadId: string) {
  const viewer = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  return useQuery({ queryKey: ['enquiriesForLead', leadId, viewer?.key, viewer?.role, demoMode], enabled: !!leadId && !!viewer?.key, queryFn: () => getDataSource(demoMode).enquiries.listForLead(leadId) });
}

// docs/plans/43-site-manager-report-and-client-id-integration-master-plan.md
// §4.2 (Phase G) -- real per-client cost-attribution ledger, same
// per-lead query-key shape as the hooks above.
export function useCostAttributionsForLead(leadId: string) {
  const viewer = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  return useQuery({
    queryKey: ['costAttributionsForLead', leadId, viewer?.key, viewer?.role, demoMode],
    enabled: !!leadId,
    queryFn: () => getDataSource(demoMode).costAttributions.listForLead(leadId),
  });
}

// Master Spec Section 4's lifecycle-automation gap: a manual stage
// change (e.g. FollowUpSection's "Mark as Lost") previously left no
// trace anywhere -- fire-and-forget, matches useLogDownload's own
// never-block-the-caller contract, since a missed log entry is real but
// non-fatal, unlike a failed lead update itself.
export function useLogActivity() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  const qc = useQueryClient();
  return (client: string, action: string, detail: string | null, leadId: string) => {
    if (!profile) return;
    getDataSource(demoMode)
      .activityLog.log(profile.key, profile.name, client, action, detail, leadId)
      .then(() => qc.invalidateQueries({ queryKey: ['activityForLead', leadId] }))
      .catch(() => {});
  };
}

export function useAuditForLead(leadId: string, paymentIds: string[]) {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  const ids = sortedIds(paymentIds);
  return useQuery({
    queryKey: ['auditForLead', leadId, profile?.key, profile?.role, demoMode, ids.join(',')],
    enabled: !!leadId && profile?.role === 'manager',
    retry: false,
    queryFn: async ({ signal }) => {
      const ds = getDataSource(demoMode);
      const [leadEvents, paymentEvents] = await Promise.all([
        ds.audit.list({ entityType: 'lead', entityIds: [leadId] }),
        readForLeadIds(ids, (chunk) => {
          signal.throwIfAborted();
          return ds.audit.list({ entityType: 'payment', entityIds: chunk });
        }),
      ]);
      signal.throwIfAborted();
      // Preserve the existing latest-200 payment-event window without oversized URLs.
      const latestPaymentEvents = paymentEvents.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id - b.id).slice(0, 200);
      return [...leadEvents, ...latestPaymentEvents].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id - b.id);
    },
  });
}

