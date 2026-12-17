import { canEditVisitSchedule, updateCurrentVisitSchedule, type VisitScheduleSnapshot } from './rescheduleVisit.ts';

export class VisitCancellationConflict extends Error {
  constructor() {
    super('The visit changed or was already cancelled. Review the latest booking. No cancellation notice was sent.');
  }
}

export async function writeCancelledSiteVisit(
  db: NonNullable<ReturnType<typeof import('../../../data/client').getSupabaseClient>>,
  expected: VisitScheduleSnapshot,
  reason: string,
  actor: { key: string; name: string },
  now = new Date().toISOString(),
): Promise<Record<string, unknown>> {
  if (!canEditVisitSchedule(expected)) throw new VisitCancellationConflict();
  const note = reason.trim();
  if (!note) throw new Error('A cancellation reason is required.');
  const { data, error } = await updateCurrentVisitSchedule(db, expected, {
    deleted_at: now, deleted_by: actor.key, deleted_by_name: actor.name, cancellation_reason: note,
  });
  if (error) throw error;
  if (!data) throw new VisitCancellationConflict();
  if (data.id !== expected.id || data.agent_key !== expected.agentKey || data.visit_date !== expected.visitDate ||
      data.visit_time !== expected.visitTime || data.deleted_by !== actor.key || data.cancellation_reason !== note ||
      typeof data.deleted_at !== 'string' || Date.parse(data.deleted_at) !== Date.parse(now)) {
    throw new Error('The cancellation could not be verified.');
  }
  return data;
}
