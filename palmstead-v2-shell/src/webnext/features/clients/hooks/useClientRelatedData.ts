"use client";

import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { requireSupabase } from '@/lib/supabase.client';
import { readPaymentsForVisibleLeads } from '../../payments/lib/readPaymentEvidence';
import { readClientActivity, readClientContracts, readClientContractGenerations, readClientContractRequests, type ClientContractGeneration } from '../lib/readClientHistory';
import { getDataSource } from '../../../data/source';
import { useSessionStore } from '../../../auth/useSessionStore';
import type { ActivityLogEntry, AllocationRequest, Complaint, Contract, ContractRequest, Payment, SiteVisit } from '../../../types/domain';

export interface ClientRelatedData {
  payments: Payment[];
  siteVisits: SiteVisit[];
  allocations: AllocationRequest[];
  contractRequests: ContractRequest[];
  complaints: Complaint[];
  contracts: Contract[];
  contractGenerations: ClientContractGeneration[];
  activity: ActivityLogEntry[];
}

// Master Rebuild Spec 17.2: "Open customer -> all related leads, payments,
// visits, allocations, contracts and complaints." Fetch payments by this
// customer's lead IDs. The database's payments RLS policy still controls which
// rows the current role can read, while the lead filter avoids an extra,
// viewer-agent filter that can hide a staff member's own client's payments.
// Client activity and contract metadata are also read by exact lead IDs.
// Existing RLS remains authoritative; legacy unlinked visits/cases retain their readers.
export function useClientRelatedData(leadIds: string[] = []) {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const agentKey = profile?.key ?? '';
  const role = profile?.role ?? 'agent';
  const clientLeadIds = [...new Set(leadIds)].sort();
  // The selected client is resolved from the permitted lead register.
  // Do not start broad related reads during an unresolved or unmatched route.
  const canReadClient = profile?.active === true && !!agentKey && clientLeadIds.length > 0;

  const payments = useQuery({
    queryKey: ['payments', 'client360', agentKey, role, demoMode, clientLeadIds],
    enabled: canReadClient,
    queryFn: async ({ signal }) => {
      if (!demoMode) return readPaymentsForVisibleLeads(requireSupabase(), clientLeadIds, signal);
      const ds = getDataSource(demoMode);
      return (await Promise.all(clientLeadIds.map((leadId) => ds.payments.listForLead(leadId)))).flat();
    },
  });
  const related = useQuery({
    queryKey: ['clientRelatedData', agentKey, role, clientLeadIds, demoMode],
    enabled: canReadClient,
    retry: false, // Do not repeat every related read when just one page fails.
    queryFn: async ({ signal }): Promise<Omit<ClientRelatedData, 'payments'>> => {
      const ds = getDataSource(demoMode);
      const db = demoMode ? null : requireSupabase();
      const [siteVisits, allocations, contractRequests, complaints, contracts, contractGenerations, activity] = await Promise.all([
        role === 'manager' ? ds.siteVisits.listAll() : ds.siteVisits.listForAgent(agentKey),
        ds.allocationRequests.list(agentKey, role),
        db ? readClientContractRequests(db, clientLeadIds, signal) : ds.contractRequests.list(agentKey, role),
        role === 'manager' ? ds.complaints.listAll() : ds.complaints.listForAgent(agentKey),
        db ? readClientContracts(db, clientLeadIds, signal) : ds.contracts.list(),
        db ? readClientContractGenerations(db, clientLeadIds, signal) : ds.contractGenerations.list(),
        db ? readClientActivity(db, clientLeadIds, signal) : Promise.all(clientLeadIds.map((leadId) => ds.activityLog.listForLead(leadId, signal))).then(rows => rows.flat()),
      ]);
      return { siteVisits, allocations, contractRequests, complaints, contracts, contractGenerations, activity };
    },
  });
  const data = useMemo(() => related.data && payments.data
    ? { ...related.data, payments: payments.data }
    : undefined, [related.data, payments.data]);
  // Disabled observers can still expose warm cached data. Suppress it until
  // the viewer and selected lead IDs are valid.
  const error = canReadClient ? related.error ?? payments.error ??
    (related.isPaused || payments.isPaused ? new Error('Client records could not be verified while offline.') : null) : null;
  const isFetching = canReadClient && (related.isFetching || payments.isFetching);
  return {
    data: canReadClient && !error ? data : undefined,
    isLoading: canReadClient && (related.isLoading || payments.isLoading || (isFetching && !data)),
    isFetching, error,
    refetch: () => canReadClient ? Promise.all([related.refetch(), payments.refetch()]) : Promise.resolve([]),
  };
}
