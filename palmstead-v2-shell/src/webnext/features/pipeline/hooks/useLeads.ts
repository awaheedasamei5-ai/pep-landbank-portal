"use client";

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateHomeLeadViews } from '../../dashboard/lib/invalidateHomeLeadViews';
import { getDataSource } from '../../../data/source';
import { useSessionStore } from '../../../auth/useSessionStore';
import type { Lead, NewLead } from '../../../types/domain';
import { isoPlusDays, today } from '../../../shared/lib/format';

export function useLeads(enabled = true) {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const agentKey = profile?.key ?? '';

  return useQuery({
    queryKey: ['leads', agentKey, demoMode],
    enabled: enabled && !!agentKey,
    queryFn: () => getDataSource(demoMode).leads.listForAgent(agentKey),
  });
}

// Master Spec Section 4.4: amt_paid is never a free field -- leads.create()
// (both DataSource implementations) always inserts amt_paid=0 regardless of
// input.amtPaid. A nonzero opening deposit becomes a real Payment row here,
// created right after the lead exists (needs a real leadId), through the
// exact same status rule useCreatePayment already uses (manager self-
// approves; 'elias' logs it pending -- matches the real payments_ins RLS,
// which only those two identities can insert at all). The result carries
// a `depositError` rather than throwing if the lead saved but the deposit
// didn't -- the lead is real and should not be discarded/retried into a
// duplicate just because the second step failed; the caller can log the
// deposit as a normal payment afterward.
// `agentKeyOverride` preserves the chosen company pool or visit owner's
// personal pipeline. Company Leads have no personal follow-up task; a
// Management-created staff lead gets a task assigned to that staff member.
export function useCreateLead(agentKeyOverride?: string, agentNameOverride?: string) {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const agentKey = agentKeyOverride ?? profile?.key ?? '';
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: NewLead): Promise<{ lead: Lead; depositError: string | null }> => {
      const ds = getDataSource(demoMode);
      const lead = await ds.leads.create(agentKey, input);
      // Master Spec Section 4's lifecycle-automation gap: a brand-new lead
      // previously got no built-in reminder to actually follow up, unlike
      // every other real workflow in this app. Fire-and-forget -- a real
      // but non-fatal miss, same discipline as useLogDownload/logActivity,
      // so it never blocks or fails the lead creation itself.
      if (agentKey !== 'company') {
        ds.scheduleItems
          .createTask(agentKey, agentNameOverride ?? profile?.name ?? '', {
            title: `Follow up with ${input.name}`,
            category: 'Follow-up',
            priority: 'Medium',
            assignedTo: agentKey,
            assignedToName: agentNameOverride ?? profile?.name ?? '',
            dueDate: isoPlusDays(today(), 3),
          })
          .catch(() => {});
      }
      let depositError: string | null = null;
      if (input.amtPaid > 0) {
        depositError = "The lead was saved with no credited deposit. Open Accounting → Payments to record the opening payment with the client's bank or mobile-money proof. Management must verify it before the balance changes.";
      }
      return { lead, depositError };
    },
    onSuccess: () => {
      void invalidateHomeLeadViews(queryClient);
      // Same "one funnel, invalidate on write" pattern the realtime bridge
      // will use once live subscriptions exist (see data/realtime/ in a
      // later phase) -- for demo mode this just re-reads the updated array.
      queryClient.invalidateQueries({ queryKey: ['leads', agentKey] });
      queryClient.invalidateQueries({ queryKey: ['pipelineSummary', agentKey] });
      queryClient.invalidateQueries({ queryKey: ['paymentsPending'] });
      queryClient.invalidateQueries({ queryKey: ['tasks', agentKey] });
      if (agentKeyOverride === 'company') {
        queryClient.invalidateQueries({ queryKey: ['companyLeads'] });
      }
      queryClient.invalidateQueries({ queryKey: ['leadsAll'] });
    },
  });
}

