"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { requireSupabase } from "@/lib/supabase.client";
import { invalidatePostedPaymentViews } from "@/webnext/features/payments/lib/invalidatePaymentViews";

import {
  PENDING_APPROVAL_PAGE_SIZE,
  type PendingApprovalCursor,
  validatePendingApprovalPage,
} from "./pending-approval-pagination";

// Real Payments (Finance app, Part B.1 -- docs/plans/04-finance-app-plan.md).
// Every write that touches a lead's amt_paid/balance goes through the real
// approve_payment/decline_payment/flag_payment_needs_correction/resubmit_payment
// RPCs (SECURITY DEFINER, already live) -- never a bare client update. That is
// the exact lockstep rule this project's own `pipeline-payment-integrity`
// memory exists because of: a prior incident where a deleted test payment
// kept feeding real financial figures because a write path bypassed the
// single real source of truth.
export const PAYMENT_METHODS = [
  "Ecobank",
  "Stanbic Bank",
  "MTN MoMo",
  "Vodafone Cash",
  "Hubtel",
  "Cash",
  "Other",
] as const;

export interface LeadOption {
  id: string;
  name: string;
  contact: string | null;
  clientNo: string | null;
  agentKey: string;
  plotType: string | null;
  grandTotal: number;
  amtPaid: number;
}

export interface Payment {
  id: string;
  leadId: string;
  leadName: string;
  agentKey: string;
  clientName: string | null;
  amount: number;
  paymentMethod: string | null;
  status: "pending" | "approved" | "declined" | "needs_correction" | "voided";
  loggedBy: string | null;
  voidReason: string | null;
  receiptNumber: string | null;
  receiptProofPath: string | null;
  referenceNumber: string | null;
  note: string | null;
  correctionReason: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  paidAfterApproval: number | null;
  balanceAfterApproval: number | null;
  contractTotalAtApproval: number | null;
  approvalSnapshotIsLegacy: boolean;
  paymentDate: string;
  createdAt: string;
}

type RawPayment = {
  id: string;
  lead_id: string;
  agent_key: string;
  client_name: string | null;
  amount: number;
  payment_method: string | null;
  status: Payment["status"];
  logged_by: string | null;
  void_reason: string | null;
  receipt_number: string | null;
  receipt_proof_path: string | null;
  reference_number: string | null;
  note: string | null;
  correction_reason: string | null;
  decided_by_name: string | null;
  decided_at: string | null;
  paid_after_approval: number | null;
  balance_after_approval: number | null;
  contract_total_at_approval: number | null;
  approval_snapshot_is_legacy: boolean;
  payment_date: string;
  created_at: string;
  leads: { name: string } | { name: string }[] | null;
};

function leadName(row: RawPayment): string {
  const l = row.leads;
  if (!l) return row.client_name ?? "Unknown";
  return Array.isArray(l) ? (l[0]?.name ?? row.client_name ?? "Unknown") : (l.name ?? row.client_name ?? "Unknown");
}

function mapPayment(row: RawPayment): Payment {
  return {
    id: row.id,
    leadId: row.lead_id,
    leadName: leadName(row),
    agentKey: row.agent_key,
    clientName: row.client_name,
    amount: Number(row.amount),
    paymentMethod: row.payment_method,
    status: row.status,
    loggedBy: row.logged_by,
    voidReason: row.void_reason,
    receiptNumber: row.receipt_number,
    receiptProofPath: row.receipt_proof_path,
    referenceNumber: row.reference_number,
    note: row.note,
    correctionReason: row.correction_reason,
    decidedByName: row.decided_by_name,
    decidedAt: row.decided_at,
    paidAfterApproval: row.paid_after_approval == null ? null : Number(row.paid_after_approval),
    balanceAfterApproval: row.balance_after_approval == null ? null : Number(row.balance_after_approval),
    contractTotalAtApproval: row.contract_total_at_approval == null ? null : Number(row.contract_total_at_approval),
    approvalSnapshotIsLegacy: row.approval_snapshot_is_legacy,
    paymentDate: row.payment_date,
    createdAt: row.created_at,
  };
}

export function useHasPaymentsManage() {
  return useQuery({
    queryKey: ["has-permission", "payments.manage"],
    queryFn: async () => {
      const sb = requireSupabase();
      const { data, error } = await sb.rpc("has_permission", { p_key: "payments.manage" });
      if (error) throw error;
      return Boolean(data);
    },
  });
}

export function usePayments() {
  return useQuery({
    queryKey: ["finance-payments"],
    queryFn: async (): Promise<Payment[]> => {
      const sb = requireSupabase();
      const { data, error } = await sb
        .from("payments")
        .select(
          "id,lead_id,agent_key,client_name,amount,payment_method,status,logged_by,void_reason,receipt_number,receipt_proof_path,reference_number,note,correction_reason,decided_by_name,decided_at,paid_after_approval,balance_after_approval,contract_total_at_approval,approval_snapshot_is_legacy,payment_date,created_at,leads(name)",
        )
        .order("created_at", { ascending: false })
        .limit(300);
      if (error) throw error;
      return ((data ?? []) as unknown as RawPayment[]).map(mapPayment);
    },
  });
}

export function usePendingApprovalQueue(agentKey: string | null, canManage: boolean) {
  const qc = useQueryClient();
  // Existing Finance mutation invalidations also refresh this distinct descendant read.
  const queryKey = ["finance-payments", "pending-approval", agentKey, canManage] as const;
  const ownerKey = canManage ? null : agentKey;
  const query = useInfiniteQuery({
    queryKey,
    enabled: Boolean(agentKey),
    initialPageParam: null as PendingApprovalCursor | null,
    retry: false,
    queryFn: async ({ pageParam, signal }) => {
      if (!agentKey) throw new Error("Approval queue access is unavailable.");
      const sb = requireSupabase();
      let request = sb
        .from("payments")
        .select(
          "id,lead_id,agent_key,client_name,amount,payment_method,status,logged_by,void_reason,receipt_number,receipt_proof_path,reference_number,note,correction_reason,decided_by_name,decided_at,paid_after_approval,balance_after_approval,contract_total_at_approval,approval_snapshot_is_legacy,payment_date,created_at,leads(name)",
          { count: "exact" },
        )
        .eq("status", "pending")
        .order("created_at", { ascending: true, nullsFirst: false })
        .order("id", { ascending: true })
        .limit(PENDING_APPROVAL_PAGE_SIZE)
        .abortSignal(signal);
      if (ownerKey !== null) request = request.eq("agent_key", ownerKey);
      if (pageParam) {
        // This tuple came from a response already verified as timestamp/UUID, not form input.
        if (pageParam.createdAt === null) {
          request = request.is("created_at", null).gt("id", pageParam.id);
        } else {
          request = request.or(
            `created_at.gt.${pageParam.createdAt},and(created_at.eq.${pageParam.createdAt},id.gt.${pageParam.id}),created_at.is.null`,
          );
        }
      }
      const { data, count, error } = await request;
      if (error || !Array.isArray(data)) throw new Error("Approval queue could not be read.");
      const rows = data as unknown as RawPayment[];
      const nextCursor = validatePendingApprovalPage(rows, count, pageParam, ownerKey);
      return { rows: rows.map(mapPayment), nextCursor };
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
  return {
    ...query,
    restart: () => qc.resetQueries({ queryKey, exact: true }),
  };
}

export function useLeadSearch(search: string, enabled = true) {
  return useQuery({
    queryKey: ["finance-lead-search", search],
    queryFn: async (): Promise<LeadOption[]> => {
      const sb = requireSupabase();
      let query = sb
        .from("leads")
        .select("id,name,contact,client_no,agent_key,plot_type,grand_total,amt_paid")
        .is("deleted_at", null)
        .order("name", { ascending: true })
        .limit(25);
      if (search.trim()) query = query.ilike("name", `%${search.trim()}%`);
      const { data, error } = await query;
      if (error) throw error;
      return (
        (data ?? []) as {
          id: string;
          name: string;
          contact: string | null;
          client_no: string | null;
          agent_key: string;
          plot_type: string | null;
          grand_total: number | null;
          amt_paid: number | null;
        }[]
      ).map((l) => ({
        id: l.id,
        name: l.name,
        contact: l.contact,
        clientNo: l.client_no,
        agentKey: l.agent_key,
        plotType: l.plot_type,
        grandTotal: Number(l.grand_total ?? 0),
        amtPaid: Number(l.amt_paid ?? 0),
      }));
    },
    enabled,
  });
}

export class PaymentApprovalUnconfirmed extends Error {
  readonly paymentId: string;

  constructor(paymentId: string) {
    super("The payment entry was saved, but approval could not be confirmed.");
    this.name = "PaymentApprovalUnconfirmed";
    this.paymentId = paymentId;
  }
}

export function useLogPayment(callerRole: "agent" | "manager" | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      lead: LeadOption;
      amount: number;
      paymentMethod: string;
      paymentDate: string;
      note: string;
      referenceNumber: string;
    }) => {
      const sb = requireSupabase();
      const { data: inserted, error } = await sb
        .from("payments")
        .insert({
          lead_id: input.lead.id,
          agent_key: input.lead.agentKey,
          client_name: input.lead.name,
          amount: input.amount,
          payment_method: input.paymentMethod || null,
          note: input.note || null,
          reference_number: input.referenceNumber || null,
          status: "pending",
          payment_date: input.paymentDate,
        })
        .select("id")
        .single();
      if (error) throw error;

      // Management-logged payments still land through the real
      // approve_payment RPC (not a direct amt_paid write) so there is
      // exactly one code path that ever updates a lead's balance -- matching
      // V1's rule that a Management-held login's own payment entries land
      // approved immediately, everyone else's land pending for review.
      let approved = false;
      let paidAfterApproval: number | null = null;
      let balanceAfterApproval: number | null = null;
      let contractTotalAtApproval: number | null = null;
      let approvalSnapshotIsLegacy = false;
      if (callerRole === "manager") {
        let approval: unknown;
        try {
          const response = await sb.rpc("approve_payment", { p_payment_id: inserted.id });
          if (response.error) throw response.error;
          approval = response.data;
        } catch {
          // The insert has already succeeded. A timeout also cannot prove
          // that approval failed. Re-read both pending and posted views
          // rather than inviting a second insert or claiming a receipt.
          void qc.invalidateQueries({ queryKey: ["finance-payments"] });
          void invalidatePostedPaymentViews(qc);
          throw new PaymentApprovalUnconfirmed(inserted.id);
        }
        approved = true;
        const snapshot = approval as { new_amt_paid?: number; new_balance?: number; contract_total?: number } | null;
        paidAfterApproval = snapshot?.new_amt_paid == null ? null : Number(snapshot.new_amt_paid);
        balanceAfterApproval = snapshot?.new_balance == null ? null : Number(snapshot.new_balance);
        contractTotalAtApproval = snapshot?.contract_total == null ? null : Number(snapshot.contract_total);
        const { data: storedSnapshot } = await sb
          .from("payments")
          .select("paid_after_approval,balance_after_approval,contract_total_at_approval,approval_snapshot_is_legacy")
          .eq("id", inserted.id)
          .maybeSingle();
        if (storedSnapshot) {
          const row = storedSnapshot as {
            paid_after_approval: number | null;
            balance_after_approval: number | null;
            contract_total_at_approval: number | null;
            approval_snapshot_is_legacy: boolean;
          };
          paidAfterApproval = row.paid_after_approval == null ? paidAfterApproval : Number(row.paid_after_approval);
          balanceAfterApproval =
            row.balance_after_approval == null ? balanceAfterApproval : Number(row.balance_after_approval);
          contractTotalAtApproval =
            row.contract_total_at_approval == null ? contractTotalAtApproval : Number(row.contract_total_at_approval);
          approvalSnapshotIsLegacy = row.approval_snapshot_is_legacy;
        }
      }
      const payment: Payment = {
        id: inserted.id as string,
        leadId: input.lead.id,
        leadName: input.lead.name,
        agentKey: input.lead.agentKey,
        clientName: input.lead.name,
        amount: input.amount,
        paymentMethod: input.paymentMethod || null,
        status: approved ? "approved" : "pending",
        loggedBy: (await sb.auth.getUser()).data.user?.id ?? null,
        voidReason: null,
        receiptNumber: null,
        receiptProofPath: null,
        referenceNumber: input.referenceNumber || null,
        note: input.note || null,
        correctionReason: null,
        decidedByName: null,
        decidedAt: null,
        paidAfterApproval,
        balanceAfterApproval,
        contractTotalAtApproval,
        approvalSnapshotIsLegacy,
        paymentDate: input.paymentDate,
        createdAt: new Date().toISOString(),
      };
      return payment;
    },
    onSuccess: (payment) => {
      void qc.invalidateQueries({ queryKey: ["finance-payments"] });
      if (payment.status === "approved") void invalidatePostedPaymentViews(qc);
      else {
        void invalidateUnpostedPaymentViews(qc);
        void qc.invalidateQueries({ queryKey: ["finance-lead-search"] });
      }
    },
  });
}

function invalidateClientPaymentEffects(qc: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: ["finance-payments"] }),
    invalidatePostedPaymentViews(qc),
  ]);
}

export function useEditClientPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      id: string; amount: number; paymentDate: string; method: string;
      reference: string; note: string; reason: string;
    }) => {
      const { error } = await requireSupabase().rpc("finance_edit_client_payment", {
        p_payment_id: input.id, p_amount: input.amount, p_payment_date: input.paymentDate,
        p_method: input.method, p_reference: input.reference, p_note: input.note,
        p_reason: input.reason,
      });
      if (error) throw error;
    },
    onSuccess: () => { void invalidateClientPaymentEffects(qc); },
  });
}

export function useVoidClientPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string; reason: string }) => {
      const { error } = await requireSupabase().rpc("finance_void_client_payment", {
        p_payment_id: input.id, p_reason: input.reason,
      });
      if (error) throw error;
    },
    onSuccess: () => { void invalidateClientPaymentEffects(qc); },
  });
}

export function useApprovePayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (paymentId: string) => {
      const sb = requireSupabase();
      const { data, error } = await sb.rpc("approve_payment", { p_payment_id: paymentId });
      if (error) throw error;
      const result = data as { new_amt_paid?: number; new_balance?: number; contract_total?: number } | null;
      const { data: storedSnapshot } = await sb
        .from("payments")
        .select("paid_after_approval,balance_after_approval,contract_total_at_approval,approval_snapshot_is_legacy")
        .eq("id", paymentId)
        .maybeSingle();
      const row = storedSnapshot as {
        paid_after_approval: number | null;
        balance_after_approval: number | null;
        contract_total_at_approval: number | null;
        approval_snapshot_is_legacy: boolean;
      } | null;
      let paidAfterApproval = result?.new_amt_paid == null ? null : Number(result.new_amt_paid);
      let balanceAfterApproval = result?.new_balance == null ? null : Number(result.new_balance);
      let contractTotalAtApproval = result?.contract_total == null ? null : Number(result.contract_total);
      if (row?.paid_after_approval != null) paidAfterApproval = Number(row.paid_after_approval);
      if (row?.balance_after_approval != null) balanceAfterApproval = Number(row.balance_after_approval);
      if (row?.contract_total_at_approval != null) contractTotalAtApproval = Number(row.contract_total_at_approval);
      const approvalSnapshotIsLegacy = row?.approval_snapshot_is_legacy ?? false;
      return {
        paidAfterApproval,
        balanceAfterApproval,
        contractTotalAtApproval,
        approvalSnapshotIsLegacy,
      };
    },
    onSuccess: () => {
      // Preserve the approval queue's existing await; slower report reads must
      // not hold up the confirmed receipt UI.
      void invalidatePostedPaymentViews(qc);
      return qc.invalidateQueries({ queryKey: ["finance-payments"] });
    },
  });
}

// These actions update pending counts and ledger status, not collected
// cash or the linked Pipeline balance.
function invalidateUnpostedPaymentViews(qc: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: ["finance-overview"] }),
    qc.invalidateQueries({ queryKey: ["report-payments"] }),
  ]);
}

export function useDeclinePayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ paymentId, reason }: { paymentId: string; reason: string }) => {
      const sb = requireSupabase();
      const { error } = await sb.rpc("decline_payment", { p_payment_id: paymentId, p_reason: reason || null });
      if (error) throw error;
    },
    onSuccess: () => {
      void invalidateUnpostedPaymentViews(qc);
      return qc.invalidateQueries({ queryKey: ["finance-payments"] });
    },
  });
}

export function useFlagPaymentCorrection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ paymentId, reason }: { paymentId: string; reason: string }) => {
      const sb = requireSupabase();
      const { error } = await sb.rpc("flag_payment_needs_correction", { p_payment_id: paymentId, p_reason: reason });
      if (error) throw error;
    },
    onSuccess: () => {
      void invalidateUnpostedPaymentViews(qc);
      return qc.invalidateQueries({ queryKey: ["finance-payments"] });
    },
  });
}

export function useResubmitPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { paymentId: string; amount: number; paymentMethod: string; note: string }) => {
      const sb = requireSupabase();
      const { error } = await sb.rpc("resubmit_payment", {
        p_payment_id: input.paymentId,
        p_amount: input.amount,
        p_payment_method: input.paymentMethod || null,
        p_note: input.note || null,
        p_receipt_proof_path: null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      void invalidateUnpostedPaymentViews(qc);
      return qc.invalidateQueries({ queryKey: ["finance-payments"] });
    },
  });
}


