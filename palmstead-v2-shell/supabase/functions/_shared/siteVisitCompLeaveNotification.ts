// Prepare notifications from committed, evidence-backed comp-leave events.
// This module does not grant leave, choose a phone, enqueue a delivery, or
// call an SMS provider. A dispatcher must recheck recipient access, the
// current request status, and the approved staff SMS policy before sending.
const DUTIES_URL = 'https://palmstead-v2-shell.vercel.app/dashboard/site-visits/duties';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export type CompLeaveNotificationEvent = {
  // Postgres event IDs are bigint; retrieve the exact decimal string.
  eventId: string;
  eventType: 'requested' | 'approved' | 'declined' | 'cancelled';
  requestId: string;
  requestStatus: 'pending' | 'approved' | 'declined' | 'cancelled';
  requesterId: string;
  actorId: string;
  evidenceBacked: boolean;
  leaveDate: string;
};

export type CompLeaveNotificationProfile = {
  id: string;
  role: 'agent' | 'manager';
  active: boolean;
};

export type CompLeaveNotification = {
  eventKey: string;
  deduplicationKey: string;
  kind: 'site_visit_comp_leave_requested' | 'site_visit_comp_leave_approved';
  requestId: string;
  recipientId: string;
  recipientRole: 'management' | 'requester';
  body: string;
};

function validUuid(value: string): string | null {
  return /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value) ? value.toLowerCase() : null;
}

function formatDutyLeaveDate(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

export function buildCompLeaveNotifications(event: CompLeaveNotificationEvent, profiles: readonly CompLeaveNotificationProfile[]): CompLeaveNotification[] {
  if (event.evidenceBacked !== true || typeof event.eventId !== 'string' || !/^[1-9]\d{0,18}$/.test(event.eventId)) return [];
  if (event.eventId.length === 19 && event.eventId > '9223372036854775807') return [];
  const requestId = validUuid(event.requestId);
  const requesterId = validUuid(event.requesterId);
  const actorId = validUuid(event.actorId);
  if (!requestId || !requesterId || !actorId) return [];

  // Identity, not phone or name, determines audience and idempotency.
  // Treat inconsistent duplicate profile data as inactive/ambiguous.
  const people = new Map<string, CompLeaveNotificationProfile | null>();
  for (const profile of profiles) {
    const id = validUuid(profile.id);
    if (!id || (profile.role !== 'agent' && profile.role !== 'manager') || typeof profile.active !== 'boolean') continue;
    const previous = people.get(id);
    if (previous === null || (previous && (previous.active !== profile.active || previous.role !== profile.role))) {
      people.set(id, null);
    } else {
      people.set(id, { ...profile, id });
    }
  }

  const actor = people.get(actorId);
  const requester = people.get(requesterId);
  if (!actor?.active || !requester?.active) return [];

  if (event.eventType === 'requested' && event.requestStatus === 'pending' && actorId === requesterId) {
    const eventKey = `site-visit-comp-leave:${event.eventId}:requested`;
    return [...people.keys()].sort().flatMap((id): CompLeaveNotification[] => {
      const person = people.get(id);
      if (id === requesterId || !person?.active || person.role !== 'manager') return [];
      return [{
        eventKey,
        deduplicationKey: `${eventKey}:${id}`,
        kind: 'site_visit_comp_leave_requested',
        requestId,
        recipientId: id,
        recipientRole: 'management',
        body: `Palmstead: A Site Visit leave request is ready for review. Sign in: ${DUTIES_URL}`,
      }];
    });
  }

  if (event.eventType === 'approved' && event.requestStatus === 'approved' && actorId !== requesterId && actor.role === 'manager') {
    const date = formatDutyLeaveDate(event.leaveDate);
    if (!date) return [];
    const eventKey = `site-visit-comp-leave:${event.eventId}:approved`;
    return [{
      eventKey,
      deduplicationKey: `${eventKey}:${requesterId}`,
      kind: 'site_visit_comp_leave_approved',
      requestId,
      recipientId: requesterId,
      recipientRole: 'requester',
      body: `Congratulations! Your Site Visit leave is approved for ${date}. Sign in: ${DUTIES_URL}`,
    }];
  }

  return [];
}
