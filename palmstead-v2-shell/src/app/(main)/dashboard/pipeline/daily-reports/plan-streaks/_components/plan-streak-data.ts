const invalid = () => new Error("Could not verify team plan submissions.");
const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const dayValue = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const instant = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === value;
};
const dayDifference = (a: string, b: string) => (Date.parse(a) - Date.parse(b)) / 86_400_000;
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
};

export function parseManagementPlanStreaks(raw: unknown) {
  const { day, window_start: windowStart, recent_start: recentStart, staff, submissions } = record(raw);
  if (
    !dayValue(day) ||
    !dayValue(windowStart) ||
    !dayValue(recentStart) ||
    windowStart > recentStart ||
    recentStart > day ||
    dayDifference(day, windowStart) > 59 ||
    dayDifference(day, recentStart) > 6 ||
    !Array.isArray(staff) ||
    !Array.isArray(submissions)
  )
    throw invalid();
  const ids = new Set<string>();
  const rows = staff.map((rawStaff: unknown) => {
    const { staff_id: id, name, run_count: run, run_start: start, last_confirmed: latest } = record(rawStaff);
    if (
      !uuid(id) ||
      ids.has(id) ||
      typeof name !== "string" ||
      !name.trim() ||
      typeof run !== "number" ||
      !Number.isInteger(run) ||
      run < 0 ||
      run > 60
    )
      throw invalid();
    ids.add(id);
    if (run === 0 && start === null && latest === null) return { id, name, run, start, latest };
    if (
      !(
        run > 0 &&
        dayValue(start) &&
        dayValue(latest) &&
        windowStart <= start &&
        start <= latest &&
        latest <= day &&
        run <= dayDifference(latest, start) + 1
      )
    )
      throw invalid();
    return { id, name, run, start, latest };
  });
  const receiptIds = new Set<string>();
  const receipts = submissions.map((rawReceipt: unknown) => {
    const { staff_id: id, work_day: workDay, submitted_at: submittedAt, task_count: taskCount } = record(rawReceipt);
    if (
      !uuid(id) ||
      !ids.has(id) ||
      !dayValue(workDay) ||
      workDay < recentStart ||
      workDay > day ||
      typeof submittedAt !== "string" ||
      !Number.isFinite(Date.parse(submittedAt)) ||
      typeof taskCount !== "number" ||
      !Number.isSafeInteger(taskCount) ||
      taskCount < 1 ||
      receiptIds.has(id + workDay)
    )
      throw invalid();
    receiptIds.add(id + workDay);
    return { id, workDay, submittedAt, taskCount };
  });
  return { day, windowStart, recentStart, staff: rows, submissions: receipts };
}
