import type { AttendanceRecord } from '../../../types/domain';
import { formatAttendanceClock } from './attendanceGeo';

type CorrectionRecord = Pick<AttendanceRecord, 'workDate' | 'signInAt' | 'signOutAt'>;
type PunchPatch = { signInAt?: string | null; signOutAt?: string | null };

export function attendancePunchInput(iso: string | null): string {
  if (!iso) return '';
  const input = formatAttendanceClock(new Date(iso));
  return input === '—' ? '' : input;
}

export function attendancePunchDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

export function attendanceCorrectionTimestamp(workDate: string, existing: string | null, time: string): string {
  // Ghana is UTC year-round. An existing punch may be on the next Ghana
  // calendar date (e.g. overnight checkout); changing its time keeps that date.
  const date = attendancePunchDate(existing) ?? workDate;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new Error('Enter a valid Ghana time before saving.');
  }
  const next = new Date(`${date}T${time}:00.000Z`);
  if (!Number.isFinite(next.getTime()) || next.toISOString().slice(0, 10) !== date) {
    throw new Error('The work date could not be verified.');
  }
  return next.toISOString();
}

export function attendanceCorrectionPatch(row: CorrectionRecord, editIn: string, editOut: string): PunchPatch {
  const patch: PunchPatch = {};
  if (editIn !== attendancePunchInput(row.signInAt)) patch.signInAt = editIn === '' ? null : attendanceCorrectionTimestamp(row.workDate, row.signInAt, editIn);
  if (editOut !== attendancePunchInput(row.signOutAt)) patch.signOutAt = editOut === '' ? null : attendanceCorrectionTimestamp(row.workDate, row.signOutAt, editOut);
  return patch;
}
