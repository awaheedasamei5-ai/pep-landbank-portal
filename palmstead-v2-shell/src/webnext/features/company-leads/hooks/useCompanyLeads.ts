"use client";

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateHomeLeadViews } from '../../dashboard/lib/invalidateHomeLeadViews';
import { getDataSource } from '../../../data/source';
import { useSessionStore } from '../../../auth/useSessionStore';
import { invalidateLeadRegisters } from '../../pipeline/lib/invalidateLeadRegisters';

// Real leads_upd_company RLS (confirmed live): manager or
// elias/emmanuel/elizabeth, same roster as canViewClientDatabase() in
// index.html -- distinct from Plot Inventory's manager/elias/emmanuel
// (no elizabeth there), two genuinely different real permission sets.
export function useCanManageCompanyLeads(): boolean {
  const profile = useSessionStore((s) => s.profile);
  return !!profile && (profile.role === 'manager' || ['elias', 'emmanuel', 'elizabeth'].includes(profile.key));
}

export function useCompanyLeads() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profileKey = useSessionStore((s) => s.profile?.key ?? '');
  return useQuery({ queryKey: ['companyLeads', profileKey, demoMode], enabled: !!profileKey,
    queryFn: () => getDataSource(demoMode).leads.listCompany() });
}

// Reuses the existing staff.list() (Memorandum's recipient picker already
// established this real, unfiltered `profiles` read) rather than adding a
// second, narrower staff-fetch method -- just filters to agents here.
export function useAgentRoster() {
  const demoMode = useSessionStore((s) => s.demoMode);
  return useQuery({
    queryKey: ['agentRoster'],
    queryFn: async () => (await getDataSource(demoMode).staff.list()).filter((p) => p.role === 'agent'),
  });
}

export function useAssignCompanyLead() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, agentKey }: { id: string; agentKey: string }) => getDataSource(demoMode).leads.assign(id, agentKey),
    onSuccess: () => {
      void invalidateHomeLeadViews(queryClient);
      queryClient.invalidateQueries({ queryKey: ['companyLeads'] });
      // The lead now genuinely belongs to a real agent (Master Spec
      // 17.1: "Assignment changes owner") -- their own Pipeline/Master
      // Pipeline queries need to see it too, not just stop showing it
      // here.
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leadsAll'] });
    },
  });
}

// Hands a Company Lead to a staff member for follow-up without the real
// ownership transfer useAssignCompanyLead does -- agent_key stays
// 'company' (see assignHandler's own comment in data/source.ts). The
// Master register still shows this shared row and its handler/source.
export function useAssignCompanyLeadHandler() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, agentKey }: { id: string; agentKey: string | null }) => getDataSource(demoMode).leads.assignHandler(id, agentKey),
    onSuccess: () => { void invalidateLeadRegisters(queryClient); },
  });
}

export function useSetLeadSource() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, source }: { id: string; source: string }) => getDataSource(demoMode).leads.setSource(id, source),
    onSuccess: () => { void invalidateLeadRegisters(queryClient); },
  });
}
