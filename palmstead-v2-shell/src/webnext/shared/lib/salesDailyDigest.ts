export type DigestKind = "morning" | "evening";
export type DigestItem = Record<string, string | number | null>;

export interface DigestStaff {
  key: string;
  name: string;
  tasks: DigestItem[];
  pipeline?: {
    leads: number;
    value: number;
    paid: number;
    outstanding: number;
    stages: { stage: string; count: number }[];
  };
  companyLeadsAssigned?: number;
  followUps: DigestItem[];
  leadNextActions: DigestItem[];
  visitsScheduled: DigestItem[];
  newLeads: DigestItem[];
  calls: DigestItem[];
  otherActivity: DigestItem[];
  visitRequests: DigestItem[];
  approvedReceipts: DigestItem[];
  tasksCompletedToday: DigestItem[];
  tasksMissed: DigestItem[];
}

export interface DigestSnapshot {
  date: string;
  kind: DigestKind;
  timezone: string;
  generatedAt: string;
  staff: DigestStaff[];
  confirmedPlanSubmissions?: unknown;
}

export interface DigestRun {
  id: string;
  local_date: string;
  kind: DigestKind;
  generated_at: string;
  snapshot: DigestSnapshot;
}

export type CapturedPlanTotals =
  | { status: "legacy" | "unavailable" }
  | { status: "captured"; submitted_plans: number; tasks_in_submitted_plans: number };

/** Used by both dashboard and PDFs. Do not recompute a captured figure. */
export function capturedPlanTotals(run: DigestRun | null | undefined): CapturedPlanTotals {
  if (run?.kind !== "morning" || !Object.hasOwn(run.snapshot, "confirmedPlanSubmissions")) return { status: "legacy" };
  const value = run.snapshot.confirmedPlanSubmissions;
  if (!value || typeof value !== "object") return { status: "unavailable" };
  const { version, submitted_plans, tasks_in_submitted_plans } = value as Record<string, unknown>;
  if (version !== 1 || typeof submitted_plans !== "number" || typeof tasks_in_submitted_plans !== "number" ||
      !Number.isSafeInteger(submitted_plans) || !Number.isSafeInteger(tasks_in_submitted_plans) ||
      submitted_plans < 0 || tasks_in_submitted_plans < submitted_plans ||
      (submitted_plans === 0 && tasks_in_submitted_plans !== 0)) return { status: "unavailable" };
  return { status: "captured", submitted_plans, tasks_in_submitted_plans };
}

export interface DigestDelivery {
  id: string;
  run_id: string;
  status: "queued" | "sending" | "accepted" | "failed" | "needs_review" | "blocked";
  attempt_count: number;
  provider_accepted_at: string | null;
  last_error: string | null;
}

export function digestTotals(snapshot: DigestSnapshot) {
  return snapshot.staff.reduce(
    (total, staff) => ({
      tasks: total.tasks + staff.tasks.length,
      tasksOpenToday: total.tasksOpenToday + staff.tasks.filter((task) => task.status === "open").length,
      followUps: total.followUps + staff.followUps.length + staff.leadNextActions.length,
      visitsScheduled: total.visitsScheduled + staff.visitsScheduled.length,
      calls: total.calls + staff.calls.length,
      newLeads: total.newLeads + staff.newLeads.length,
      visitRequests: total.visitRequests + staff.visitRequests.length,
      tasksCompleted: total.tasksCompleted + staff.tasksCompletedToday.length,
      tasksMissed: total.tasksMissed + staff.tasksMissed.length,
      approvedReceipts: total.approvedReceipts + staff.approvedReceipts.length,
      approvedCash:
        total.approvedCash + staff.approvedReceipts.reduce((sum, payment) => sum + Number(payment.amount || 0), 0),
    }),
    {
      tasks: 0,
      followUps: 0,
      visitsScheduled: 0,
      calls: 0,
      newLeads: 0,
      visitRequests: 0,
      tasksCompleted: 0,
      tasksMissed: 0,
      approvedReceipts: 0,
      approvedCash: 0,
      tasksOpenToday: 0,
    },
  );
}
