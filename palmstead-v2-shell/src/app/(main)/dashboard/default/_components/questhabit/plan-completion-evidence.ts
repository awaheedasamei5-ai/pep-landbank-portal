type NoCountStatus = "off" | "paused" | "calendar_review" | "no_plan" | "evidence_unavailable";
export type PlanCompletion =
  | { status: NoCountStatus }
  | { status: "ready"; planned: number; confirmed: number; open: number; review: number };

export const planCompletionKey = (staffKey: string, day: string) => ["staff-plan-completion", staffKey, day] as const;

export function parsePlanCompletion(value: unknown, day: string): PlanCompletion {
  if (!value || typeof value !== "object") throw new Error("Completion evidence unavailable.");
  const data = value as Record<string, unknown>;
  if (data.day !== day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("Completion evidence belongs to another day.");
  const status = data.status;
  if (status === "off" || status === "paused" || status === "calendar_review" ||
      status === "no_plan" || status === "evidence_unavailable") return { status };
  const { planned, confirmed, open, review } = data;
  const count = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 50;
  if (status !== "ready" || !count(planned) || !count(confirmed) || !count(open) || !count(review) ||
      !planned || confirmed + open + review !== planned) throw new Error("Completion evidence is incomplete.");
  return { status, planned, confirmed, open, review };
}

export function describePlanCompletion(result: PlanCompletion): string | null {
  switch (result.status) {
    case "off": return null;
    case "paused": return "Today is excused. It does not count as a missed day.";
    case "calendar_review": return "Today’s workday status is under review. Nothing counts as missed.";
    case "no_plan": return "No confirmed plan for today. Closing a task is not the same as confirming a plan.";
    case "evidence_unavailable": return "The submitted plan could not be verified in full.";
    case "ready": {
      const totals = `${result.confirmed} of ${result.planned} planned tasks confirmed done.`;
      return totals + (result.review ? ` ${result.review} ${result.review === 1 ? "task needs" : "tasks need"} review.` : "")
        + (result.open ? ` ${result.open} still open.` : "");
    }
  }
}
