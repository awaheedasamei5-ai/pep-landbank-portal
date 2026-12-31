import { requireSupabase } from "@/lib/supabase.client";

export const PLAN_MONTHS: Record<string, number> = { "3 Months": 3, "6 Months": 6, "9 Months": 9, "12 Months": 12 };
export const CANDIDATE_FIELDS =
  "id,name,contact,agent_key,payment_plan,grand_total,net_total,deposit_target,amt_paid,balance";
export type CandidateRaw = {
  id: string;
  name: string;
  contact: string | null;
  agent_key: string;
  payment_plan: string | null;
  grand_total: number | null;
  net_total: number | null;
  deposit_target: number | null;
  amt_paid: number | null;
  balance: number | null;
};
type ScheduleState = {
  id: string;
  lead_id: string;
  status: "active" | "paused" | "completed" | "review_required" | "superseded";
};
export type EnrollmentReview = {
  lead: CandidateRaw;
  anchor: string | null;
  schedule: ScheduleState | null;
};

export function monthlyAmount(row: CandidateRaw): number {
  const months = PLAN_MONTHS[row.payment_plan ?? ""] ?? 0;
  if (!months || row.grand_total == null) return 0;
  const fallbackDeposit = Math.round((row.net_total ?? row.grand_total) * 0.3);
  const deposit = Math.min(row.grand_total, Math.max(0, row.deposit_target ?? fallbackDeposit));
  return Math.round((row.grand_total - deposit) / months);
}

export function enrollmentBlock(review: EnrollmentReview): string | null {
  if (review.schedule && review.schedule.status !== "review_required") {
    return review.schedule.status === "active" || review.schedule.status === "paused"
      ? "This client already has an active or paused monthly schedule. Review the existing schedule instead."
      : "This client has an earlier schedule. Review its history before creating another.";
  }
  if (
    !PLAN_MONTHS[review.lead.payment_plan ?? ""] ||
    !review.anchor ||
    !(Number(review.lead.grand_total) > Number(review.lead.amt_paid ?? 0)) ||
    monthlyAmount(review.lead) <= 0
  ) {
    return "A clear monthly plan, approved first payment and outstanding instalment balance are required.";
  }
  return null;
}

// Attestations belong to this exact authorized review, never merely a selected name.
export function enrollmentReviewKey(actorKey: string, review: EnrollmentReview): string {
  const l = review.lead;
  return JSON.stringify([
    actorKey,
    l.id,
    l.name,
    l.contact,
    l.agent_key,
    l.payment_plan,
    l.grand_total,
    l.net_total,
    l.deposit_target,
    l.amt_paid,
    l.balance,
    review.anchor,
    review.schedule?.id ?? null,
    review.schedule?.status ?? null,
  ]);
}

export async function loadEnrollmentReview(leadId: string, signal?: AbortSignal): Promise<EnrollmentReview> {
  const db = requireSupabase();
  // Get the exact lead and earliest approved payment independently of the candidate list.
  let leadQuery = db.from("leads").select(CANDIDATE_FIELDS).eq("id", leadId).is("deleted_at", null);
  let anchorQuery = db
    .from("payments")
    .select("payment_date")
    .eq("lead_id", leadId)
    .eq("status", "approved")
    .order("payment_date", { ascending: true })
    .order("id", { ascending: true })
    .limit(1);
  let openQuery = db
    .from("finance_monthly_payment_schedules")
    .select("id,lead_id,status")
    .eq("lead_id", leadId)
    .in("status", ["active", "paused", "review_required"]);
  if (signal) {
    leadQuery = leadQuery.abortSignal(signal);
    anchorQuery = anchorQuery.abortSignal(signal);
    openQuery = openQuery.abortSignal(signal);
  }
  const [leadResult, anchorResult, openResult] = await Promise.all([
    leadQuery.maybeSingle(),
    anchorQuery.maybeSingle(),
    openQuery.maybeSingle(),
  ]);
  if (leadResult.error) throw leadResult.error;
  if (anchorResult.error) throw anchorResult.error;
  if (openResult.error) throw openResult.error;
  if (!leadResult.data || leadResult.data.id !== leadId) throw new Error("The selected client is no longer available.");
  let schedule = openResult.data as ScheduleState | null;
  if (!schedule) {
    // Preserve the existing manual review rule for older completed/replaced plans.
    let historyQuery = db
      .from("finance_monthly_payment_schedules")
      .select("id,lead_id,status")
      .eq("lead_id", leadId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .limit(1);
    if (signal) historyQuery = historyQuery.abortSignal(signal);
    const history = await historyQuery.maybeSingle();
    if (history.error) throw history.error;
    schedule = history.data as ScheduleState | null;
  }
  if (
    schedule &&
    (schedule.lead_id !== leadId ||
      !["active", "paused", "review_required", "completed", "superseded"].includes(schedule.status))
  )
    throw new Error("The selected client's schedule could not be verified.");
  if (signal?.aborted) throw new Error("The review was cancelled.");
  return { lead: leadResult.data as CandidateRaw, anchor: anchorResult.data?.payment_date ?? null, schedule };
}
