type VisitSlot = {
  id: string; visitDate: string; visitTime?: string | null;
  agentKey: string; deletedAt?: string | null; attended?: boolean | null;
};

function ghanaSlotSeconds(value?: string | null) {
  const time = (value ?? '').trim().replace(/^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+/i, '');
  const ampm = /^(1[0-2]|0?[1-9]):([0-5][0-9])\s*([ap]m)$/i.exec(time);
  if (ampm) return ((Number(ampm[1]) % 12 + (ampm[3].toLowerCase() === 'pm' ? 12 : 0)) * 60 + Number(ampm[2])) * 60;
  const plain = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(time);
  return plain ? (Number(plain[1]) * 60 + Number(plain[2])) * 60 + Number(plain[3] ?? 0) : null;
}

export function visitAttendanceSnapshot(visit: VisitSlot) {
  return JSON.stringify([visit.id, visit.agentKey, visit.visitDate,
    ghanaSlotSeconds(visit.visitTime) ?? (visit.visitTime ?? '').trim(), visit.deletedAt ?? null, visit.attended ?? null]);
}

/** Ghana uses UTC year-round. Arrival may be recorded early on the booked day. */
export function visitAttendanceTiming(visit: VisitSlot | null | undefined, now = Date.now()) {
  const blocked = { canAttend: false, canNoShow: false, timed: false };
  if (!visit || visit.deletedAt || !/^\d{4}-\d{2}-\d{2}$/.test(visit.visitDate)) return blocked;
  const start = Date.parse(`${visit.visitDate}T00:00:00Z`);
  if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== visit.visitDate) return blocked;
  const seconds = ghanaSlotSeconds(visit.visitTime);
  const timed = seconds !== null;
  const noShowAt = timed ? start + seconds * 1000 : start + 86_400_000;
  return { canAttend: now >= start, canNoShow: now >= noShowAt, timed };
}
