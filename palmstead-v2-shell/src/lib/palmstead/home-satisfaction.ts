export type HomeSatisfaction = {
  scope: "mine" | "company";
  from: string;
  through: string;
} & (
  | { state: "empty"; responses: 0; average: null; positivePercent: null }
  | { state: "insufficient"; responses: null; average: null; positivePercent: null }
  | { state: "rated"; responses: number; average: number; positivePercent: number }
);

function dateKey(input: unknown): input is string {
  if (typeof input !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input)) return false;
  const parsed = new Date(`${input}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === input;
}

export function parseHomeSatisfaction(value: unknown, allowCompany: boolean): HomeSatisfaction {
  const unavailable = () => { throw new Error("Could not verify Site Visit feedback."); };
  if (typeof value !== "object" || value === null || Array.isArray(value)) return unavailable();
  const row = value as Record<string, unknown>;
  const { from, through, scope, state, responses, average, positivePercent } = row;
  if (row.format !== 1 || (scope !== "mine" && !(allowCompany && scope === "company"))
    || !dateKey(from) || !dateKey(through) || Date.parse(through) - Date.parse(from) !== 89 * 86_400_000) {
    return unavailable();
  }
  if (state === "empty" && responses === 0 && average === null && positivePercent === null) {
    return { scope, from, through, state, responses, average, positivePercent };
  }
  if (state === "insufficient" && responses === null && average === null && positivePercent === null) {
    return { scope, from, through, state, responses, average, positivePercent };
  }
  if (state === "rated" && typeof responses === "number" && Number.isSafeInteger(responses) && responses >= 5
    && typeof average === "number" && Number.isFinite(average) && average >= 1 && average <= 5
    && typeof positivePercent === "number" && Number.isInteger(positivePercent) && positivePercent >= 0 && positivePercent <= 100) {
    return { scope, from, through, state, responses, average, positivePercent };
  }
  return unavailable();
}
