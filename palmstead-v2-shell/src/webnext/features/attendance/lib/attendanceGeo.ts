// V1's real logic (pep-landbank-portal, main branch), preserved exactly
// as business rules -- no UI/architecture borrowed from V1, per the
// governing plan. haversineMeters is V1's own great-circle distance
// function; matchOfficeLocation and computeLateness are the same real
// geofence/lateness decisions V1 makes, just written as pure, testable
// functions instead of inline script logic.
import type { OfficeLocation, AttendancePolicy } from '../../../types/domain';

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(Math.max(0, Math.min(1, a))));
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
  const active = offices.filter((o) => o.isActive);
  if (!active.length) return { isAtOffice: false, matchedOffice: null, nearestDistanceMeters: null };
  let nearestDist = Infinity;
  let nearestInside = Infinity;
  let matchedOffice: OfficeLocation | null = null;
  for (const office of active) {
    const dist = haversineMeters(lat, lng, office.lat, office.lng);
    nearestDist = Math.min(nearestDist, dist);
    if (dist <= office.radiusMeters && dist < nearestInside) {
      matchedOffice = office;
      nearestInside = dist;
    }
  }
  return { isAtOffice: !!matchedOffice, matchedOffice, nearestDistanceMeters: Number.isFinite(nearestDist) ? nearestDist : null };
}

export type OfficePosition = { status: "inside" | "outside" | "unverified"; office: OfficeLocation | null };
const validPoint=(lat:number,lng:number)=>Number.isFinite(lat)&&Number.isFinite(lng)&&Math.abs(lat)<=90&&Math.abs(lng)<=180&&!!(lat||lng);

// Candidate for the next server parity pass. The reported accuracy circle
// must fit entirely within one office radius before classifying in-office.
export function classifyOfficePosition(lat:number,lng:number,accuracy:number,offices:OfficeLocation[]):OfficePosition {
  const active=offices.filter(o=>o.isActive);
  if(!validPoint(lat,lng)||!Number.isFinite(accuracy)||accuracy<=0||accuracy>10000||!active.length||
    active.some(o=>!validPoint(o.lat,o.lng)||!Number.isFinite(o.radiusMeters)||o.radiusMeters<25||o.radiusMeters>2000)) {
    return {status:"unverified",office:null};
  }
  const ranked=active.map(o=>({office:o,meters:haversineMeters(o.lat,o.lng,lat,lng)})).sort((a,b)=>a.meters-b.meters);
  const inside=ranked.find(x=>x.meters+accuracy<=x.office.radiusMeters);
  if(inside)return {status:"inside",office:inside.office};
  return {status:ranked.every(x=>x.meters-accuracy>x.office.radiusMeters)?"outside":"unverified",office:null};
}

// V1's real cutoff rule: sign-in after work_start_time + grace_minutes
// is late. Compares by minutes-since-midnight so it's timezone-neutral
// as long as both the punch time and the policy are read in the same
// local time, matching V1's own plain string-compare approach's intent
// without its DST/format fragility.
export function computeLateness(signInAt: Date, policy: AttendancePolicy | null): boolean {
  if (!policy) return false;
  const [sh, sm] = policy.workStartTime.split(':').map(Number);
  const startMinutes = sh * 60 + sm + policy.graceMinutes;
  const parts = new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Accra',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(signInAt);
  const punchMinutes = Number(parts.find(p=>p.type==='hour')?.value)*60+Number(parts.find(p=>p.type==='minute')?.value);
  return punchMinutes > startMinutes;
}

export function isConfiguredWorkday(date: Date, policy: AttendancePolicy | null): boolean {
  if (!policy) return date.getDay() >= 1 && date.getDay() <= 5;
  return policy.workDays.includes(date.getDay());
}
