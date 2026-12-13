import { useMemo } from "react";

import { requireSupabase } from "@/lib/supabase.client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useSessionStore } from "../../../auth/useSessionStore";
import { getDataSource } from "../../../data/source";
import type { Lead, Payment } from "../../../types/domain";
import { useConfig } from "../../manager/hooks/useConfigSettings";
import { useStaffDirectory } from "../../memos/hooks/useMemos";
import { approvedEntriesByLead, comparePaidBalance } from "../../payments/lib/paymentBalanceEvidence";
import { readDataCheckFinancialInputs } from "../../payments/lib/readPaymentEvidence";
import type { DataIssue } from "../lib/dataIntegrityCheck";
import { runDataIntegrityCheck } from "../lib/dataIntegrityCheck";

export interface PaymentReconciliationItem {
  lead: Lead;
  ownerName: string;
  approvedPayments: Payment[];
  approvedTotal: number | null;
  difference: number | null;
}

// docs/plans/19-data-check-plan.md -- company-wide for a manager
// (matches renderDataCheck(null) in index.html, scans every agent's
// leads), agent-scoped otherwise (renderDataCheck(DB.leads), the
// agent's own pipeline only). Real server-side dismiss state (not
// localStorage) -- see data_check_dismissals' own RLS comment for why
// a manager's dismissal needs to carry a real is_company_wide flag.
export function useDataCheck() {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const isManager = profile?.active === true && profile.role === "manager";
  const agentKey = profile?.key ?? "";
  const queryClient = useQueryClient();

  const configQuery = useConfig();
  const config = configQuery.data;
  const { data: staff } = useStaffDirectory();
  const nameFor = useMemo(() => new Map((staff ?? []).map((s) => [s.key, s.name])), [staff]);

  const financial = useQuery({
    queryKey: ["data-check-financial", agentKey, profile?.role, demoMode],
    enabled: profile?.active === true && (isManager || Boolean(agentKey && agentKey !== "company")),
    retry: false,
    queryFn: async ({ signal }) => {
      if (!demoMode) return readDataCheckFinancialInputs(requireSupabase(), isManager ? null : agentKey, signal);
      const ds = getDataSource(true);
      const leads = await (isManager ? ds.leads.listAll() : ds.leads.listForAgent(agentKey));
      const payments = (await Promise.all(leads.map((lead) => ds.payments.listForLead(lead.id)))).flat();
      return { leads, payments };
    },
  });
  const siteVisitsQuery = useQuery({
    queryKey: ["dataCheckSiteVisits", agentKey, profile?.role, demoMode],
    enabled: profile?.active === true,
    queryFn: () => getDataSource(demoMode).siteVisits.listAll(),
  });
  // Phase 8 (C2.11) -- same scoping rule every other per-agent-owned
  // table on this screen already uses (isManager -> company-wide).
  const complaintsQuery = useQuery({
    queryKey: ["dataCheckComplaints", isManager, agentKey],
    enabled: profile?.active === true,
    queryFn: () => {
      const ds = getDataSource(demoMode);
      return isManager ? ds.complaints.listAll() : ds.complaints.listForAgent(agentKey);
    },
  });
  const referralsQuery = useQuery({
    queryKey: ["dataCheckReferrals", isManager, agentKey],
    enabled: profile?.active === true,
    queryFn: () => getDataSource(demoMode).referrals.listForAgent(agentKey, isManager),
  });
  const allocationRequestsQuery = useQuery({
    queryKey: ["dataCheckAllocations", isManager, agentKey],
    enabled: profile?.active === true,
    queryFn: () => getDataSource(demoMode).allocationRequests.list(agentKey, isManager ? "manager" : "agent"),
  });
  const dismissalsQuery = useQuery({
    queryKey: ["dataCheckDismissals"],
    enabled: profile?.active === true,
    queryFn: () => getDataSource(demoMode).dataCheckDismissals.list(),
  });

  const scanQueries = [financial, siteVisitsQuery, complaintsQuery, referralsQuery, allocationRequestsQuery, dismissalsQuery, configQuery];
  const scanError = scanQueries.find(query => query.isError)?.error ?? null;
  const isLoading = !scanError && scanQueries.some(query => !query.isSuccess || query.isFetching);

  const allIssues = useMemo(() => {
    if (scanError || !config || !financial.data || !siteVisitsQuery.data) return [];
    return runDataIntegrityCheck(
      financial.data.leads,
      financial.data.payments,
      siteVisitsQuery.data,
      config,
      (key) => nameFor.get(key) ?? key,
      complaintsQuery.data ?? [],
      referralsQuery.data ?? [],
      allocationRequestsQuery.data ?? [],
    );
  }, [
    scanError, config, financial.data, siteVisitsQuery.data, nameFor,
    complaintsQuery.data, referralsQuery.data, allocationRequestsQuery.data,
  ]);

  const dismissedKeys = useMemo(
    () => new Set((dismissalsQuery.data ?? []).map((d) => `${d.leadId}_${d.issueType}`)),
    [dismissalsQuery.data],
  );
  const issues = useMemo(
    () => allIssues.filter((i) => !dismissedKeys.has(`${i.leadId}_${i.type}`)),
    [allIssues, dismissedKeys],
  );

  // This is an accounting exception queue, independent of dismissed hygiene issues.
  // A dismissed warning must never make an unexplained balance difference disappear.
  const paymentReconciliation = useMemo<PaymentReconciliationItem[]>(() => {
    if (!isManager || !financial.data || financial.isError) return [];
    const approvedByLead = approvedEntriesByLead(financial.data.payments);
    return financial.data.leads.flatMap((lead) => {
      const approvedPayments = (approvedByLead.get(lead.id) ?? []).toSorted((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
      const result = comparePaidBalance(lead.amtPaid, approvedPayments);
      if (result?.difference === 0) return [];
      return [{
        lead, ownerName: nameFor.get(lead.agent) ?? lead.agent, approvedPayments,
        approvedTotal: result?.approvedTotal ?? null, difference: result?.difference ?? null,
      }];
    }).sort((a, b) => {
      if (a.difference == null) return b.difference == null ? 0 : -1;
      if (b.difference == null) return 1;
      return Math.abs(b.difference) - Math.abs(a.difference);
    });
  }, [isManager, financial.data, financial.isError, nameFor]);

  const dismiss = useMutation({
    mutationFn: (issue: DataIssue) => {
      if (!profile) throw new Error("Not signed in");
      return getDataSource(demoMode).dataCheckDismissals.create(
        issue.leadId,
        issue.type,
        profile.key,
        profile.name,
        isManager,
      );
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["dataCheckDismissals"] }),
  });

  const totalLeads = financial.data?.leads.length ?? 0;
  const flaggedCount = new Set(issues.map((i) => i.leadId)).size;
  const hygieneScore = totalLeads ? Math.round(((totalLeads - flaggedCount) / totalLeads) * 100) : 100;

  return {
    issues,
    totalLeads,
    hygieneScore,
    isLoading,
    dismiss,
    paymentReconciliation,
    scanError,
    retryScan: () => Promise.all(scanQueries.map(query => query.refetch())),
    reconciliationLoading: financial.isPending || financial.isFetching,
    reconciliationError: financial.error,
  };
}
