export type BudgetYearChoice = { value: string; source: "implicit" | "selected" } | null;

/** Keep this in step with the Ghana date clock used by Palmstead. */
export function ghanaBudgetYear(now = new Date()) {
  return String(now.getUTCFullYear());
}

export function resolveBudgetYear(choice: BudgetYearChoice, now = new Date()) {
  const current = ghanaBudgetYear(now);
  if (choice?.source === "implicit" && choice.value !== current) {
    return { status: "confirm" as const, draftYear: choice.value, currentYear: current };
  }
  const year = choice?.value ?? current;
  if (!/^\d{4}$/.test(year) || Number(year) < 2020 || Number(year) > 2100) {
    return { status: "invalid" as const };
  }
  return { status: "ready" as const, year: Number(year) };
}
