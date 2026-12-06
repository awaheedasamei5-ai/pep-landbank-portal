"use client";

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getDataSource } from '../../../data/source';
import { useSessionStore } from '../../../auth/useSessionStore';
import type { NewPaymentEntry, PaymentMethod } from '../../../types/domain';

// Real RLS (payments_ins, confirmed live): only manager or the 'elias'
// key may log a payment at all. Screens use this to gate visibility, not
// just to decide the resulting status.
export function useCanLogPayments(): boolean {
  const profile = useSessionStore((s) => s.profile);
  return !!profile && (profile.role === 'manager' || profile.key === 'elias');
}

export function useAllLeads(enabled = true) {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profileKey = useSessionStore((s) => s.profile?.key ?? '');
  return useQuery({ queryKey: ['leadsAll', profileKey, demoMode], enabled: enabled && !!profileKey,
    queryFn: () => getDataSource(demoMode).leads.listAll() });
}

export function usePendingPayments() {
  const demoMode = useSessionStore((s) => s.demoMode);
  return useQuery({ queryKey: ['paymentsPending'], queryFn: () => getDataSource(demoMode).payments.listPending() });
}

export function useNeedsCorrectionPayments() {
  const demoMode = useSessionStore((s) => s.demoMode);
  return useQuery({ queryKey: ['paymentsNeedsCorrection'], queryFn: () => getDataSource(demoMode).payments.listNeedsCorrection() });
}

function useInvalidatePaymentEffects() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ['leadsAll'] });
    queryClient.invalidateQueries({ queryKey: ['leads'] });
    queryClient.invalidateQueries({ queryKey: ['lead'] });
    queryClient.invalidateQueries({ queryKey: ['payments'] });
    queryClient.invalidateQueries({ queryKey: ['paymentsPending'] });
    queryClient.invalidateQueries({ queryKey: ['paymentsNeedsCorrection'] });
    queryClient.invalidateQueries({ queryKey: ['activityForLead'] });
    queryClient.invalidateQueries({ queryKey: ['auditForLead'] });
    queryClient.invalidateQueries({ queryKey: ['pipelineSummary'] });
    queryClient.invalidateQueries({ queryKey: ['managerOverview'] });
    queryClient.invalidateQueries({ queryKey: ['allocationRequests'] });
  };
}

// New entries stay pending until the original client proof is attached,
// reviewed, and Management approves the payment. Approval is the only path
// that changes the lead balance and queues a company receipt.
export function useCreatePayment() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const invalidate = useInvalidatePaymentEffects();

  return useMutation({
    mutationFn: async ({ input, leadName, leadAgentKey, leadContact }: { input: NewPaymentEntry; leadName: string; leadAgentKey: string; leadContact?: string }) => {
      const payment = await getDataSource(demoMode).payments.create(input, leadName, leadAgentKey, 'pending');
      return payment;
    },
    onSuccess: invalidate,
  });
}

export function useApprovePayment() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  const invalidate = useInvalidatePaymentEffects();

  return useMutation({
    mutationFn: async ({ paymentId }: { paymentId: string; leadName?: string; leadContact?: string; amount?: number }) => {
      const result = await getDataSource(demoMode).payments.approve(paymentId, profile?.key ?? '', profile?.name ?? '');
      // Master Spec 7.3/7.4: this approval just pushed the lead over the
      // allocation eligibility threshold, and approve_payment (or its
      // demo equivalent) already auto-raised the allocation_requests row
      // -- alert the agent in charge to log in and act on it, same
      // fire-and-forget pattern as the client thank-you SMS above.
      const autoAllocationPhone = result.autoAllocation?.agentPhone;
      if (autoAllocationPhone) {
        const a = result.autoAllocation!;
        getDataSource(demoMode)
          .sms.send(
            autoAllocationPhone,
            `Hi ${a.agentName ?? ''}, ${a.clientName} is now due for plot allocation. Please log in to Palmstead to request their allocation. - PEP Landbank`,
            'allocation_due',
            profile?.key ?? null
          )
          .catch(() => {});
      }
      return result;
    },
    onSuccess: invalidate,
  });
}

export function useDeclinePayment() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  const invalidate = useInvalidatePaymentEffects();

  return useMutation({
    mutationFn: ({ paymentId, reason }: { paymentId: string; reason?: string }) => getDataSource(demoMode).payments.decline(paymentId, profile?.key ?? '', profile?.name ?? '', reason),
    onSuccess: invalidate,
  });
}

// Master Spec Section 6's Needs-Correction workflow -- manager sends a
// pending payment back for a fix instead of declining it outright.
export function useFlagPaymentNeedsCorrection() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const invalidate = useInvalidatePaymentEffects();

  return useMutation({
    mutationFn: ({ paymentId, reason }: { paymentId: string; reason: string }) => getDataSource(demoMode).payments.flagNeedsCorrection(paymentId, reason),
    onSuccess: invalidate,
  });
}

// The logging staff member (or manager) edits the flagged payment and
// sends it back to 'pending' for a fresh review.
export function useResubmitPayment() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const invalidate = useInvalidatePaymentEffects();

  return useMutation({
    mutationFn: ({ paymentId, input }: { paymentId: string; input: { amount: number; paymentMethod?: PaymentMethod | null; note?: string | null; receiptProofPath?: string | null } }) =>
      getDataSource(demoMode).payments.resubmit(paymentId, input),
    onSuccess: invalidate,
  });
}

// Uploads the original proof after payment creation. A failed upload leaves
// the payment pending and unapprovable, ready for a retry.
export function useUploadPaymentProof() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  const invalidate = useInvalidatePaymentEffects();

  return useMutation({
    mutationFn: ({ paymentId, file }: { paymentId: string; file: File }) => getDataSource(demoMode).payments.uploadProof(paymentId, profile?.key ?? '', file),
    onSuccess: invalidate,
  });
}

