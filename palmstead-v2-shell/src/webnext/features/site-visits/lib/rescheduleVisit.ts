import type { SiteVisit } from '../../../types/domain';

export type VisitScheduleSnapshot = Pick<SiteVisit, 'id' | 'agentKey' | 'visitDate' | 'visitTime' | 'rescheduledAt' | 'leadId' | 'attended' | 'status' | 'deletedAt'>;

export class VisitRescheduleConflict extends Error {
  constructor() {
    super('The booking changed or was cancelled. Review the latest visit before moving it. No confirmation was sent.');
  }
}

export function siteVisitClockValue(value: string | null) {
  const time = (value ?? '').trim().replace(/^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+/i, '');
  const ampm = /^(1[0-2]|0?[1-9]):([0-5][0-9])\s*([ap]m)$/i.exec(time);
  if (ampm) return `${String(Number(ampm[1]) % 12 + (ampm[3].toLowerCase() === 'pm' ? 12 : 0)).padStart(2, '0')}:${ampm[2]}`;
  const plain = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(time);
  return plain ? `${plain[1].padStart(2, '0')}:${plain[2]}${plain[3] && plain[3] !== '00' ? ':' + plain[3] : ''}` : '';
}

export function visitScheduleSnapshot(visit: VisitScheduleSnapshot): VisitScheduleSnapshot {
  const { id, agentKey, visitDate, visitTime, rescheduledAt, leadId, attended, status, deletedAt } = visit;
  return { id, agentKey, visitDate, visitTime, rescheduledAt, leadId, attended, status, deletedAt };
}

export function canEditVisitSchedule(visit: VisitScheduleSnapshot) {
  return !visit.deletedAt && !/^(?:cancelled|canceled)$/i.test(visit.status.trim());
}

export const canRescheduleVisit = canEditVisitSchedule;

export function isSameVisitSlot(visit: VisitScheduleSnapshot, newDate: string, newTime: string | null) {
  const current = siteVisitClockValue(visit.visitTime);
  return visit.visitDate === newDate &&
    (current ? current === siteVisitClockValue(newTime) : !visit.visitTime?.trim() && !newTime);
}

type VisitClient = NonNullable<ReturnType<typeof import('../../../data/client').getSupabaseClient>>;

/** Site Visit writes must still match the active schedule captured by the screen. */
export function updateCurrentVisitSchedule(db: VisitClient, expected: VisitScheduleSnapshot, patch: Record<string, unknown>) {
  let request = db.from('site_visits').update(patch)
    .eq('id', expected.id).is('deleted_at', null).eq('agent_key', expected.agentKey)
    .eq('visit_date', expected.visitDate);
  request = expected.visitTime === null ? request.is('visit_time', null) : request.eq('visit_time', expected.visitTime);
  request = expected.rescheduledAt === null ? request.is('rescheduled_at', null) : request.eq('rescheduled_at', expected.rescheduledAt);
  request = expected.leadId === null ? request.is('lead_id', null) : request.eq('lead_id', expected.leadId);
  request = expected.attended === null ? request.is('attended', null) : request.eq('attended', expected.attended);
  // Older rows with null status are displayed as Pending by the mapper.
  request = expected.status === 'Pending' ? request.or('status.eq.Pending,status.is.null') : request.eq('status', expected.status);
  return request.select().maybeSingle();
}

export async function writeRescheduledSiteVisit(
  db: VisitClient,
  expected: VisitScheduleSnapshot,
  newDate: string,
  newTime: string | null,
  actor: { key: string; name: string },
  now = new Date().toISOString(),
): Promise<Record<string, unknown>> {
  if (!canEditVisitSchedule(expected)) throw new VisitRescheduleConflict();
  if (isSameVisitSlot(expected, newDate, newTime)) throw new Error('The new visit slot is unchanged.');
  const { data, error } = await updateCurrentVisitSchedule(db, expected, {
    visit_date: newDate,
    visit_time: newTime,
    status: 'Rescheduled',
    previous_visit_date: expected.visitDate,
    rescheduled_at: now,
    rescheduled_by: actor.key,
    rescheduled_by_name: actor.name,
  });
  if (error) throw error;
  if (!data) throw new VisitRescheduleConflict();
  if (data.id !== expected.id || data.agent_key !== expected.agentKey || data.visit_date !== newDate ||
      data.visit_time !== newTime || data.previous_visit_date !== expected.visitDate ||
      data.status !== 'Rescheduled' || data.deleted_at !== null ||
      Date.parse(data.rescheduled_at) !== Date.parse(now)) {
    throw new Error('The updated visit could not be verified.');
  }
  return data;
}
