import type { LeaveRequest } from '../../../types/domain';
import { fmtLongDate } from '../../../shared/lib/format';
import { exactLeaveCalendarDays } from './leavePlanningDates';

export type PlannedLeaveSnapshot = Pick<LeaveRequest, 'id' | 'agentKey' | 'status' | 'dates' | 'letterText'>;

export function sameLeaveDates(left: readonly string[], right: readonly string[]): boolean {
  const a = exactLeaveCalendarDays(left), b = exactLeaveCalendarDays(right);
  return a.length === left.length && b.length === right.length && a.length === b.length && a.every((d, i) => d === b[i]);
}

export function samePlannedLeaveSnapshot(expected: PlannedLeaveSnapshot, actual: PlannedLeaveSnapshot | null): boolean {
  return !!actual && expected.status === 'planned' && actual.status === 'planned' && expected.id === actual.id &&
    expected.agentKey === actual.agentKey && sameLeaveDates(expected.dates, actual.dates) && expected.letterText === actual.letterText;
}

const datesBlock = (dates: readonly string[]) => 'The specific date(s) requested are:\n' + [...dates].sort().map(d => '- ' + fmtLongDate(d)).join('\n');
const count = (dates: readonly string[]) => `I am writing to formally request a leave of absence for ${dates.length} day${dates.length === 1 ? '' : 's'} in ${dates[0]?.slice(0, 4)}.`;

function replaceOnce(text: string, before: string, after: string): string {
  const first = text.indexOf(before);
  if (first < 0 || text.indexOf(before, first + before.length) >= 0) return text;
  return text.slice(0, first) + after + text.slice(first + before.length);
}

// Only replace exact template fragments. Unknown/custom wording is retained
// verbatim and must be reviewed by the applicant, never silently regenerated.
export function revisePlannedLeaveLetter(original: string, previous: readonly string[], next: readonly string[]): string {
  if (!previous.length || !next.length || sameLeaveDates(previous, next)) return original;
  return replaceOnce(replaceOnce(original, datesBlock(previous), datesBlock(next)), count(previous), count(next));
}

export function reviewedLetterMatchesDates(letter: string, originalDates: readonly string[], next: readonly string[]): boolean {
  if (!letter.trim() || !next.length) return false;
  const lines = letter.split(/\r?\n/).map(l => l.trim());
  // Require the proposed dates in the reviewed wording; reject old template
  // bullets, but do not remove personal text mentioning historical dates.
  const containsDate = (date: string) => {
    const has = (value: string) => new RegExp(`(?<![0-9])${value}(?![0-9])`).test(letter);
    return has(fmtLongDate(date)) || has(date);
  };
  return next.every(containsDate) &&
    originalDates.filter(d => !next.includes(d)).every(d => !lines.includes('- ' + fmtLongDate(d)) && !lines.includes('- ' + d));
}
