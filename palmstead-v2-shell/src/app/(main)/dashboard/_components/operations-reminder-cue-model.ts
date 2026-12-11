export type ReminderView = "schedule" | "overview";

export function readOperationsReminderCue(event: { source: unknown; data: unknown }, origin: string): ReminderView | null {
  const source = event.source as { scriptURL?: unknown } | null;
  const data = event.data as { type?: unknown; view?: unknown } | null;
  if (source?.scriptURL !== origin + "/operations-push-sw.js" || data?.type !== "palmstead:operations-reminder-open") {
    return null;
  }
  return data.view === "schedule" || data.view === "overview" ? data.view : null;
}

export function operationsReminderHref(view: ReminderView) {
  return view === "schedule" ? "/dashboard/operations?view=schedule" : "/dashboard/operations";
}
