"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { requireSupabase } from "@/lib/supabase.client";
import { invalidateClientPaymentHistory, invalidatePostedPaymentViews } from "@/webnext/features/payments/lib/invalidatePaymentViews";

import { validatePaymentProofContent } from "./receipt-file";
import { paymentLedgerRange, verifyPaymentLedgerPage } from "./payment-ledger-page";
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

export class PaymentProofAttachmentError extends Error {
  constructor(public paymentId: string, cause: unknown) {
    super(`Payment ${paymentId} was saved as pending, but its proof was not attached. Open that entry in the ledger to retry. ${cause instanceof Error ? cause.message : ""}`);
    this.name = "PaymentProofAttachmentError";
  }
}

export class UnconfirmedPaymentSaveError extends Error {
  constructor(public requestId: string) {
    super("Palmstead did not receive an entry ID. The payment may already be in the ledger.");
    this.name = "UnconfirmedPaymentSaveError";
  }
}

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
  proofReviewStatus: "unreviewed" | "matched" | "rejected";
  proofReviewNote: string | null;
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
  proof_review_status: Payment["proofReviewStatus"];
  proof_review_note: string | null;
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
    proofReviewStatus: row.proof_review_status,
    proofReviewNote: row.proof_review_note,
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

export function useHasPaymentsLog() {
  return useQuery({
    queryKey: ["has-permission", "payments.log"],
    queryFn: async () => {
      const sb = requireSupabase();
      const { data, error } = await sb.rpc("has_permission", { p_key: "payments.log" });
      if (error) throw error;
      return Boolean(data);
    },
  });
}

export function useCurrentPaymentUserId() {
  return useQuery({
    queryKey: ["finance-payment-user"],
    queryFn: async () => {
      const { data, error } = await requireSupabase().auth.getUser();
      if (error) throw error;
      return data.user?.id ?? null;
    },
  });
}

const PAYMENT_LEDGER_COLUMNS = "id,lead_id,agent_key,client_name,amount,payment_method,status,logged_by,void_reason,receipt_number,receipt_proof_path,proof_review_status,proof_review_note,reference_number,note,correction_reason,decided_by_name,decided_at,paid_after_approval,balance_after_approval,contract_total_at_approval,approval_snapshot_is_legacy,payment_date,created_at,leads(name)";

// Use the returned payment ID, not a name, amount, reference, or paged ledger search.
// Use the signed-in user's normal read permissions and allow only their own saved entry.
export async function readSavedPaymentProofRecovery(paymentId: string): Promise<Payment> {
  const sb = requireSupabase();
  const { data: session, error: authError } = await sb.auth.getUser();
  const actor = session?.user?.id;
  if (authError || !actor) throw new Error("Sign in again to check the saved payment.");
  const { data, error } = await sb.from("payments")
    .select(PAYMENT_LEDGER_COLUMNS).eq("id", paymentId).eq("logged_by", actor).maybeSingle();
  const row = data as unknown as RawPayment | null;
  if (error || !row || row.id !== paymentId || row.logged_by !== actor) {
    throw new Error("This payment could not be confirmed. Check the ledger or ask Management before logging again.");
  }
  return mapPayment(row);
}

// The server searches only the signed-in recorder's attempts. A null result
// proves this request never created a payment, even if a lead changed owners.
export async function findSavedPaymentAttempt(requestId: string): Promise<string | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) {
    throw new Error("This payment attempt cannot be checked. Ask Management for help.");
  }
  const { data, error } = await requireSupabase().rpc("finance_find_client_payment_attempt", {
    p_request_id: requestId,
  });
  if (error || (data !== null && (typeof data !== "string" || !/^[0-9a-f-]{36}$/i.test(data)))) {
    throw new Error("The payment attempt could not be checked. Try again before logging a new entry.");
  }
  return data;
}

export function financePaymentLedgerKey(viewer: { key: string; role: string } | null, page: number) {
  return ["finance-payments", "ledger", viewer?.key, viewer?.role, page] as const;
}

export function usePayments(viewer: { key: string; role: string; active: boolean } | null, page: number) {
  return useQuery({
    queryKey: financePaymentLedgerKey(viewer, page),
    enabled: viewer?.active === true,
    retry: false,
    queryFn: async ({ signal }) => {
      const sb = requireSupabase();
      const { from, to } = paymentLedgerRange(page);
      const { data, error, count } = await sb
        .from("payments")
        .select(
          PAYMENT_LEDGER_COLUMNS,
          { count: "exact" },
        )
        .order("created_at", { ascending: false, nullsFirst: false })
        .order("id", { ascending: false })
        .range(from, to)
        .abortSignal(signal);
      if (error) throw error;
      if (!Array.isArray(data)) throw new Error("Payments are unavailable.");
      const rows = data as unknown as RawPayment[];
      return { rows: rows.map(mapPayment), total: verifyPaymentLedgerPage(rows, count, page) };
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
          "id,lead_id,agent_key,client_name,amount,payment_method,status,logged_by,void_reason,receipt_number,receipt_proof_path,proof_review_status,proof_review_note,reference_number,note,correction_reason,decided_by_name,decided_at,paid_after_approval,balance_after_approval,contract_total_at_approval,approval_snapshot_is_legacy,payment_date,created_at,leads(name)",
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

export function useLeadSearch(search: string, enabled = true, ownerKey?: string) {
  return useQuery({
    queryKey: ["finance-lead-search", search, ownerKey],
    queryFn: async (): Promise<LeadOption[]> => {
      const sb = requireSupabase();
      let query = sb
        .from("leads")
        .select("id,name,contact,client_no,agent_key,plot_type,grand_total,amt_paid")
        .is("deleted_at", null)
        .order("name", { ascending: true })
        .limit(25);
      if (ownerKey) query = query.eq("agent_key", ownerKey);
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

export function useLogPayment(_callerRole: "agent" | "manager" | undefined) {
  const qc = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: async (input: {
      lead: LeadOption;
      requestId: string;
      amount: number;
      paymentMethod: string;
      paymentDate: string;
      note: string;
      referenceNumber: string;
      proofFile: File;
    }) => {
      await validatePaymentProofContent(input.proofFile);
      const sb = requireSupabase();
      let paymentId: string;
      let existing = false;
      try {
        const { data: inserted, error } = await sb.rpc("finance_log_client_payment_v2", {
          p_request_id: input.requestId, p_lead_id: input.lead.id, p_amount: input.amount,
          p_payment_date: input.paymentDate, p_method: input.paymentMethod,
          p_reference: input.referenceNumber || null, p_note: input.note || null,
        });
        const result = inserted as {
          payment_id?: unknown; created?: unknown; status?: unknown; has_proof?: unknown;
        } | null;
        if (error || typeof result?.payment_id !== "string" || !result.payment_id.trim() ||
          typeof result.created !== "boolean" || typeof result.has_proof !== "boolean" ||
          typeof result.status !== "string") throw new UnconfirmedPaymentSaveError(input.requestId);
        paymentId = result.payment_id;
        existing = !result.created;
        if (existing && (result.has_proof || !["pending", "needs_correction"].includes(result.status))) {
          return { id: paymentId, status: result.status, existing };
        }
      } catch {
        // The call has started. A lost or invalid response does not prove the insert rolled back.
        throw new UnconfirmedPaymentSaveError(input.requestId);
      }
      try {
        await attachClientPaymentProof(paymentId, input.proofFile);
      } catch (uploadError) {
        throw new PaymentProofAttachmentError(paymentId, uploadError);
      }
      // Both writes have succeeded. Return the confirmed ID without another
      // account request; the ledger provides the actual recorder and proof.
      return { id: paymentId, status: "pending" as const, existing };
    },
    onSettled: (result, error, input) => {
      if (!result && !(error instanceof PaymentProofAttachmentError || error instanceof UnconfirmedPaymentSaveError)) return;
      void invalidateUnpostedPaymentViews(qc);
      void invalidateClientPaymentHistory(qc, input.lead.id);
      void Promise.all([
        qc.invalidateQueries({ queryKey: ["finance-payments"] }),
        qc.invalidateQueries({ queryKey: ["finance-lead-search"] }),
      ]);
    },
  });
}

export async function attachClientPaymentProof(paymentId: string, file: File): Promise<void> {
  const type = await validatePaymentProofContent(file);
  const sb = requireSupabase();
  const { data: key, error: keyError } = await sb.rpc("my_key");
  if (keyError || typeof key !== "string" || !key) throw new Error("Staff identity could not be verified.");
  const extension = type === "application/pdf" ? "pdf" : type === "image/png" ? "png" : "jpg";
  const path = `${key}/${paymentId}/${crypto.randomUUID()}.${extension}`;
  const { error: uploadError } = await sb.storage.from("payment-proofs").upload(path, file, {
    upsert: false, contentType: type,
  });
  if (uploadError) throw uploadError;
  const { error: attachError } = await sb.rpc("finance_attach_client_payment_proof", {
    p_payment_id: paymentId, p_object_path: path,
  });
  if (attachError) throw attachError;
}

export function useAttachClientPaymentProof() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ paymentId, file }: { paymentId: string; file: File }) =>
      attachClientPaymentProof(paymentId, file),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["finance-payments"] }),
  });
}

export function useReviewClientPaymentProof() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ payment, matched, note }: { payment: Payment; matched: boolean; note: string }) => {
      // The server compares this reviewed snapshot under the payment's row lock.
      const { error } = await requireSupabase().rpc("finance_review_client_payment_proof_checked", {
        p_payment_id: payment.id, p_match: matched, p_note: note,
        p_expected: {
          leadId: payment.leadId, agentKey: payment.agentKey, clientName: payment.clientName,
          amount: payment.amount, paymentMethod: payment.paymentMethod, paymentDate: payment.paymentDate,
          referenceNumber: payment.referenceNumber, note: payment.note, receiptProofPath: payment.receiptProofPath,
          proofReviewStatus: payment.proofReviewStatus, proofReviewNote: payment.proofReviewNote,
        },
      });
      if (error) throw error;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["finance-payments"] }),
    onError: (error) => {
      if (typeof error === "object" && error !== null && "code" in error && error.code === "40001") {
        void qc.invalidateQueries({ queryKey: ["finance-payments"] });
      }
    },
  });
}

export async function downloadClientPaymentProof(path: string): Promise<void> {
  const reviewTab = window.open("about:blank", "_blank");
  if (!reviewTab) throw new Error("Allow this site to open the original proof.");
  try {
    reviewTab.opener = null;
    const { data, error } = await requireSupabase().storage.from("payment-proofs").createSignedUrl(path, 120);
    if (error || !data?.signedUrl || reviewTab.closed) throw new Error();
    reviewTab.location.href = data.signedUrl;
  } catch {
    reviewTab.close();
    throw new Error("The original proof could not be opened. Try again.");
  }
}

function invalidateClientPaymentEffects(qc: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: ["finance-payments"] }),
    invalidatePostedPaymentViews(qc),
  ]);
}

function correctionSnapshot(payment: Payment) {
  return {
    leadId: payment.leadId, agentKey: payment.agentKey, clientName: payment.clientName,
    loggedBy: payment.loggedBy, status: payment.status, amount: payment.amount,
    paymentMethod: payment.paymentMethod, paymentDate: payment.paymentDate, referenceNumber: payment.referenceNumber,
    note: payment.note, receiptNumber: payment.receiptNumber, receiptProofPath: payment.receiptProofPath,
    proofReviewStatus: payment.proofReviewStatus, proofReviewNote: payment.proofReviewNote,
    correctionReason: payment.correctionReason,
  };
}

export function useEditClientPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      payment: Payment; amount: number; paymentDate: string; method: string;
      reference: string; note: string; reason: string;
    }) => {
      const { error } = await requireSupabase().rpc("finance_correct_client_payment_checked", {
        p_payment_id: input.payment.id, p_operation: "edit", p_expected: correctionSnapshot(input.payment),
        p_amount: input.amount, p_payment_date: input.paymentDate,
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
    mutationFn: async (input: { payment: Payment; reason: string; allocationCorrection?: boolean }) => {
      const { error } = await requireSupabase().rpc("finance_correct_client_payment_checked", {
        p_payment_id: input.payment.id, p_operation: input.allocationCorrection ? "void-allocation" : "void",
        p_expected: correctionSnapshot(input.payment), p_amount: null, p_payment_date: null,
        p_method: null, p_reference: null, p_note: null, p_reason: input.reason,
      });
      if (error) {
        // PostgREST returns a plain object. Surface only the known allocation
        // refusals in the dialog and leave unexpected backend errors generic.
        const block = input.allocationCorrection
          ? { code: "22023", message: "Exactly one unassigned pending allocation is required. Review the allocation first." }
          : { code: "23514", message: "This payment affects an active plot allocation. Resolve the allocation first." };
        if (error.code === block.code && error.message === block.message) {
          throw new Error(block.message);
        }
        throw error;
      }
    },
    onSuccess: (_, input) => {
      void invalidateClientPaymentEffects(qc);
      if (input.allocationCorrection) {
        void qc.invalidateQueries({ queryKey: ["allocationRequests"] });
        void qc.invalidateQueries({ queryKey: ["finance-allocation-corrections"] });
      }
    },
  });
}

type AllocationCorrectionOption = { payment_id: string; lead_id: string; payment_date: string; amount: number };

export function useAllocationCorrectionOptions(viewerKey: string | undefined, leadIds: string[]) {
  return useQuery({
    queryKey: ["finance-allocation-corrections", viewerKey, leadIds],
    enabled: Boolean(viewerKey && leadIds.length),
    queryFn: async () => {
      const sb = requireSupabase();
      const options: AllocationCorrectionOption[] = [];
      for (let i = 0; i < leadIds.length; i += 100) {
        const { data, error } = await sb.rpc("finance_allocation_correction_options", {
          p_lead_ids: leadIds.slice(i, i + 100),
        });
        if (error) throw error;
        options.push(...((data ?? []) as AllocationCorrectionOption[]));
      }
      return options;
    },
  });
}

export function useApprovePayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { payment: Payment; voidedPaymentId?: string }) => {
      const sb = requireSupabase();
      const { payment } = input;
      const paymentId = payment.id;
      const { data, error } = await sb.rpc("finance_approve_client_payment_checked", {
        p_payment_id: paymentId, p_voided_payment_id: input.voidedPaymentId ?? null,
        p_expected: {
          leadId: payment.leadId, agentKey: payment.agentKey, clientName: payment.clientName,
          amount: payment.amount, paymentMethod: payment.paymentMethod, paymentDate: payment.paymentDate,
          referenceNumber: payment.referenceNumber, note: payment.note, receiptProofPath: payment.receiptProofPath,
          proofReviewStatus: payment.proofReviewStatus, proofReviewNote: payment.proofReviewNote,
        },
      });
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
    onSuccess: (_, input) => {
      // Preserve the approval queue's existing await; slower report reads must
      // not hold up the confirmed receipt UI.
      void invalidatePostedPaymentViews(qc);
      if (input.voidedPaymentId) {
        void qc.invalidateQueries({ queryKey: ["allocationRequests"] });
        void qc.invalidateQueries({ queryKey: ["finance-allocation-corrections"] });
      }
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
    mutationFn: async ({ paymentId, reason }: { paymentId: string; leadId: string; reason: string }) => {
      const sb = requireSupabase();
      const { error } = await sb.rpc("decline_payment", { p_payment_id: paymentId, p_reason: reason || null });
      if (error) throw error;
    },
    onSuccess: (_data, input) => {
      void invalidateClientPaymentHistory(qc, input.leadId);
      void invalidateUnpostedPaymentViews(qc);
      return qc.invalidateQueries({ queryKey: ["finance-payments"] });
    },
  });
}

export function useFlagPaymentCorrection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ paymentId, reason }: { paymentId: string; leadId: string; reason: string }) => {
      const sb = requireSupabase();
      const { error } = await sb.rpc("flag_payment_needs_correction", { p_payment_id: paymentId, p_reason: reason });
      if (error) throw error;
    },
    onSuccess: (_data, input) => {
      void invalidateClientPaymentHistory(qc, input.leadId);
      void invalidateUnpostedPaymentViews(qc);
      return qc.invalidateQueries({ queryKey: ["finance-payments"] });
    },
  });
}

export function useResubmitPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { paymentId: string; leadId: string; amount: number; paymentMethod: string; note: string }) => {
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
    onSuccess: (_data, input) => {
      void invalidateClientPaymentHistory(qc, input.leadId);
      void invalidateUnpostedPaymentViews(qc);
      return qc.invalidateQueries({ queryKey: ["finance-payments"] });
    },
  });
}



