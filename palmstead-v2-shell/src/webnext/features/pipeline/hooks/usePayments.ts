"use client";

import { useQuery } from '@tanstack/react-query';
import { requireSupabase } from '@/lib/supabase.client';
import { readPaymentsForVisibleLeads } from '../../payments/lib/readPaymentEvidence';
import { getDataSource } from '../../../data/source';
import { useSessionStore } from '../../../auth/useSessionStore';

// Real bug found while testing the payment-receipt feature: this used to
// call listForAgent(viewerKey), so a manager opening someone else's lead
// (via Manager Home's drill-down or Master Pipeline) always saw "no
// payments" -- filtered to the VIEWER's own payments, not the lead being
// looked at. The counted exact-lead reader preserves the same RLS scope,
// without a default response cap silently hiding older payment entries.
export function usePayments(leadId: string) {
  const viewer = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);

  return useQuery({
    queryKey: ['payments', leadId, viewer?.key, viewer?.role, demoMode],
    enabled: !!leadId && !!viewer?.key && viewer.active === true,
    retry: false,
    queryFn: ({ signal }) => demoMode
      ? getDataSource(true).payments.listForLead(leadId)
      : readPaymentsForVisibleLeads(requireSupabase(), [leadId], signal),
  });
}