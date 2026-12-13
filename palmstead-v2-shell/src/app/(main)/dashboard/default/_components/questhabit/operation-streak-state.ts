export type OperationTask = { id: string; status: "open" | "done"; start?: string | null; end?: string | null };
export type OperationDay = { total: number; done: number; tasks: readonly OperationTask[] };
export type DaySummary = { total: number; done: number; complete: boolean; latestEnd?: string; unfinishedTiming: boolean; scheduledMinutes: number; throughFive: boolean };

const start = 8 * 60 * 60;
const close = 17 * 60 * 60;
function slotSeconds(value?: string | null): number | undefined {
  const m = /^(\d{2}):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,6}))?)?$/.exec(value ?? "");
  if (!m || Number(m[1]) > 23) return undefined;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0) + Number("0." + (m[4] ?? "0"));
}
function coverageLabel(end: number) {
  // Round down, never describe a value just before 5 as "through 5 p.m.".
  const hours = Math.floor(end / 3600);
  const minute = String(Math.floor(end % 3600 / 60)).padStart(2, "0");
  return `${hours % 12 || 12}:${minute} ${hours < 12 ? "a.m." : "p.m."}`;
}
export function operationDaySummary(view?: OperationDay): DaySummary | undefined {
  if (!view || !Number.isInteger(view.total) || view.total < 0 || view.tasks.length !== view.total ||
      new Set(view.tasks.map(task => task.id)).size !== view.total ||
      view.tasks.some(task => !task.id || !["open", "done"].includes(task.status))) return undefined;
  const done = view.tasks.filter(task => task.status === "done").length;
  if (done !== view.done) return undefined;
  let end = 0, unfinishedTiming = false;
  const slots: [number, number][] = [];
  for (const task of view.tasks) {
    const from = slotSeconds(task.start), until = slotSeconds(task.end);
    if (from === undefined || until === undefined || from < start || until > close || from >= until) {
      unfinishedTiming = true;
      continue;
    }
    end = Math.max(end, until);
    slots.push([from, until]);
  }
  slots.sort((a,b)=>a[0]-b[0]);
  let seconds=0, coveredTo=start;
  for (const [from,until] of slots) {
    seconds+=Math.max(0,until-Math.max(from,coveredTo));
    coveredTo=Math.max(coveredTo,until);
  }
  return {
    total: view.total, done, complete: view.total > 0 && done === view.total,
    latestEnd: end ? coverageLabel(end) : undefined,
    unfinishedTiming, scheduledMinutes: Math.floor(seconds/60), throughFive: end===close,
  };
}
