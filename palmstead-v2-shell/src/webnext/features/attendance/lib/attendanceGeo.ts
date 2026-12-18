// The original distance and lateness rules are preserved. An office match
// checks each active office's own radius before choosing the closest match.
import type { OfficeLocation, AttendancePolicy } from '../../../types/domain';

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export interface OfficeMatch {
  isAtOffice: boolean;
  matchedOffice: OfficeLocation | null;
  nearestDistanceMeters: number | null;
}

// Checks every active real office location's own real radius -- not one
// hardcoded point, and not an approximate lat/lng degree threshold
// (which distorts badly away from the equator) -- a real haversine
// distance against each office's own configured radius_meters.
export function matchOfficeLocation(lat: number, lng: number, offices: OfficeLocation[]): OfficeMatch {
  let nearestDist = Infinity;
  let matchedOffice: OfficeLocation | null = null;
  let matchedDist = Infinity;
  for (const office of offices) {
    if (!office.isActive) continue;
    const dist = haversineMeters(lat, lng, office.lat, office.lng);
    if (!Number.isFinite(dist)) continue;
    if (dist < nearestDist) nearestDist = dist;
    if (dist <= office.radiusMeters && dist < matchedDist) {
      matchedDist = dist;
      matchedOffice = office;
    }
  }
  return {
    isAtOffice: !!matchedOffice,
    matchedOffice,
    nearestDistanceMeters: Number.isFinite(nearestDist) ? nearestDist : null,
  };
}

export const ATTENDANCE_TIME_ZONE = 'Africa/Accra';

const attendanceClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: ATTENDANCE_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function formatAttendanceClock(time: Date): string {
  return Number.isFinite(time.getTime()) ? attendanceClock.format(time) : '—';
}

// Policy times are Ghana wall time. Keep the existing strict comparison:
// the configured start plus grace is still on time at that exact minute.
export function computeLateness(signInAt: Date, policy: AttendancePolicy | null): boolean {
  if (!policy || !Number.isFinite(signInAt.getTime())) return false;
  const [sh, sm] = policy.workStartTime.split(':').map(Number);
  const startMinutes = sh * 60 + sm + policy.graceMinutes;
  const [hour, minute] = formatAttendanceClock(signInAt).split(':').map(Number);
  return hour * 60 + minute > startMinutes;
}

/** Attendance calendar dates are represented at Ghana midnight (UTC). */
export function isConfiguredWorkday(date: Date, policy: AttendancePolicy | null): boolean {
  const weekday = date.getUTCDay();
  if (!policy) return weekday >= 1 && weekday <= 5;
  return policy.workDays.includes(weekday);
}
