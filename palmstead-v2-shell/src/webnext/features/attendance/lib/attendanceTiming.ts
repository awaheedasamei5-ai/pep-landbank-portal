import { formatAttendanceClock } from './attendanceGeo';

export type AttendanceTimingPolicy = {
  effective_from: string;
  work_start_time: string;
  grace_minutes: number;
  work_days: number[] | null;
};

export type AttendanceTiming =
  | { status: 'onTime' | 'late'; minutes: number }
  | { status: 'unknown' | 'notScheduled' | 'notRecorded'; minutes: null };

function policyDay(date: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? parsed : null;
}

/** The saved late reason is evidence of what was entered, not a current label.
 * Calculate against the cutoff effective on the Ghana work date. If equally
 * effective versions disagree, don't infer a historical rule. */
export function attendanceTiming(
  workDate: string,
  signInAt: string | null,
  history: readonly AttendanceTimingPolicy[],
): AttendanceTiming {
  if (!signInAt) return { status: 'notRecorded', minutes: null };
  const day = policyDay(workDate);
  const punch = new Date(signInAt);
  if (!day || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(signInAt) || !Number.isFinite(punch.getTime()) || punch.toISOString().slice(0, 10) !== workDate) {
    return { status: 'unknown', minutes: null };
  }

  let effective: string | null = null;
  for (const policy of history) {
    if (policy.effective_from <= workDate && (!effective || policy.effective_from > effective)) effective = policy.effective_from;
  }
  if (!effective || !policyDay(effective)) return { status: 'unknown', minutes: null };
  let threshold: number | null | undefined;
  for (const candidate of history) {
    if (candidate.effective_from !== effective) continue;
    if (!Array.isArray(candidate.work_days) || candidate.work_days.some((n) => !Number.isInteger(n) || n < 0 || n > 6)) {
      return { status: 'unknown', minutes: null };
    }
    const clock = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(candidate.work_start_time);
    const grace = candidate.grace_minutes;
    if (!clock || !Number.isSafeInteger(grace) || grace < 0) return { status: 'unknown', minutes: null };
    const cutoff = Number(clock[1]) * 60 + Number(clock[2]) + grace;
    if (cutoff >= 1440) return { status: 'unknown', minutes: null };
    const scheduledCutoff = candidate.work_days.includes(day.getUTCDay()) ? cutoff : null;
    if (threshold !== undefined && threshold !== scheduledCutoff) return { status: 'unknown', minutes: null };
    threshold = scheduledCutoff;
  }
  if (threshold == null) return { status: 'notScheduled', minutes: null };
  const [hour, minute] = formatAttendanceClock(punch).split(':').map(Number);
  const minutes = Math.max(0, hour * 60 + minute - threshold);
  return { status: minutes > 0 ? 'late' : 'onTime', minutes };
}
