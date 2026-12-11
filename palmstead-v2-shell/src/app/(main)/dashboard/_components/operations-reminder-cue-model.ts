export type ReminderView = "schedule" | "overview";
export const TASK_REMINDER_FRAGMENT = "#task-reminder=";
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function readTaskReminderRef(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value) ? value.toLowerCase() : null;
}

export function readOperationsReminderCue(event: { source: unknown; data: unknown }, origin: string): { view: ReminderView; taskReminderRef: string | null } | null {
  const source = event.source as { scriptURL?: unknown } | null;
  const data = event.data as { type?: unknown; view?: unknown; taskReminderRef?: unknown } | null;
  if (source?.scriptURL !== origin + "/operations-push-sw.js" || data?.type !== "palmstead:operations-reminder-open") {
    return null;
  }
  if (data.view !== "schedule" && data.view !== "overview") return null;
  return { view: data.view, taskReminderRef: data.view === "schedule" ? readTaskReminderRef(data.taskReminderRef) : null };
}

export function operationsReminderHref(view: ReminderView, ref?: string | null) {
  const id = view === "schedule" ? readTaskReminderRef(ref) : null;
  if (id) return "/dashboard/operations?view=schedule" + TASK_REMINDER_FRAGMENT + id;
  return view === "schedule" ? "/dashboard/operations?view=schedule" : "/dashboard/operations";
}

// Retain only the exact Operations reminder fragment through a sign-in.
// It remains a browser fragment rather than a query or server parameter.
export function safeOperationsReminderFragment(path: string, hash: string): string {
  if (path !== "/dashboard/operations?view=schedule" || !hash.startsWith(TASK_REMINDER_FRAGMENT)) return "";
  const id = readTaskReminderRef(hash.slice(TASK_REMINDER_FRAGMENT.length));
  return id ? TASK_REMINDER_FRAGMENT + id : "";
}
