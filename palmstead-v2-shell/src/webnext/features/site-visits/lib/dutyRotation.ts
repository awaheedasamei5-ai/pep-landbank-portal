// Side-effect-free planning. The authoritative scheduler must supply a complete,
// server-authorized snapshot and serialize changes before publishing a roster.
export type DutySlot = {
  id: string;
  date: string; // Accra civil date
  site: string;
  status: "confirmed" | "tentative" | "cancelled";
};

export type DutyCandidate = {
  id: string;
  active: boolean;
  unavailable: ReadonlySet<string>; // approved regular/earned leave and other verified blocks
  dutyDays: number; // verified historical duty dates, across years
  weekendDays: number;
  lastDutyDate: string | null;
};

export type PublishedDuty = { slotId: string; managerId: string; date: string };
export type DutyPlanRow = DutySlot & {
  week: string;
  managerId: string | null;
  state: "assigned" | "published" | "tentative" | "cancelled" | "uncovered" | "needs_review";
};

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function civilDate(date: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Invalid duty date");
  const value = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(value.getTime()) || value.toISOString().slice(0, 10) !== date) {
    throw new Error("Invalid duty date");
  }
  return value;
}

function weekOf(date: string): string {
  const value = civilDate(date);
  value.setUTCDate(value.getUTCDate() - ((value.getUTCDay() + 6) % 7));
  return value.toISOString().slice(0, 10);
}

function isWeekend(date: string) {
  const day = civilDate(date).getUTCDay();
  return day === 0 || day === 6;
}

export function planDutyRotation(
  slots: readonly DutySlot[],
  roster: readonly DutyCandidate[],
  published: readonly PublishedDuty[],
): DutyPlanRow[] {
  const candidates = new Map(roster.map((person) => [person.id, { ...person, busy: new Set<string>() }]));
  const locks = new Map(published.map((duty) => [duty.slotId, duty]));
  if (
    candidates.size !== roster.length ||
    locks.size !== published.length ||
    new Set(slots.map((slot) => slot.id)).size !== slots.length
  ) throw new Error("Duplicate roster identity or duty slot");

  for (const person of candidates.values()) {
    if (!Number.isSafeInteger(person.dutyDays) || !Number.isSafeInteger(person.weekendDays) ||
        person.dutyDays < person.weekendDays || person.weekendDays < 0) throw new Error("Invalid duty counts");
    if (person.lastDutyDate !== null) civilDate(person.lastDutyDate);
  }

  const ordered = [...slots].sort((a, b) => cmp(a.date, b.date) || cmp(a.id, b.id));
  const slotsById = new Map(ordered.map((slot) => [slot.id, slot]));
  const weekLead = new Map<string, string>();
  const overlaps = new Set<string>();
  // Existing assignments must be accounted for before allocating any new slot.
  // Only current confirmed commitments in this planning window count toward projected load.
  // The caller must not include completed historic rows again as planning slots.
  for (const duty of [...published].sort((a, b) => cmp(a.date, b.date) || cmp(a.slotId, b.slotId))) {
    const week = weekOf(duty.date);
    const person = candidates.get(duty.managerId);
    if (!person) continue;
    const key = JSON.stringify([duty.managerId, duty.date]);
    if (person.busy.has(duty.date)) overlaps.add(key);
    person.busy.add(duty.date);
    const slot = slotsById.get(duty.slotId);
    if (slot?.date === duty.date && slot.status === "confirmed" && person.active && !person.unavailable.has(duty.date)) {
      if (!weekLead.has(week)) weekLead.set(week, person.id);
      person.dutyDays += 1;
      if (isWeekend(duty.date)) person.weekendDays += 1;
    }
  }

  return ordered.map((slot): DutyPlanRow => {
    const week = weekOf(slot.date);
    const base = { ...slot, week, managerId: null };
    const lock = locks.get(slot.id);
    if (lock) {
      const person = candidates.get(lock.managerId);
      return { ...base, managerId: lock.managerId, state:
        slot.status === "confirmed" && slot.date === lock.date && person?.active &&
        !person.unavailable.has(slot.date) && !overlaps.has(JSON.stringify([lock.managerId, lock.date]))
          ? "published" : "needs_review" };
    }
    if (slot.status !== "confirmed") return { ...base, state: slot.status };
    const person = [...candidates.values()].filter(
      (value) => value.active && !value.unavailable.has(slot.date) && !value.busy.has(slot.date),
    ).sort((a, b) =>
      Number(b.id === weekLead.get(week)) - Number(a.id === weekLead.get(week)) ||
      a.dutyDays - b.dutyDays ||
      (isWeekend(slot.date) ? a.weekendDays - b.weekendDays : 0) ||
      cmp(a.lastDutyDate ?? "", b.lastDutyDate ?? "") ||
      cmp(a.id, b.id)
    )[0];
    if (!person) return { ...base, state: "uncovered" };
    person.busy.add(slot.date);
    person.dutyDays += 1;
    if (isWeekend(slot.date)) person.weekendDays += 1;
    // Only prior history defines chronology; existing locks are handled as occupancy above.
    person.lastDutyDate = slot.date;
    if (!weekLead.has(week)) weekLead.set(week, person.id);
    return { ...base, managerId: person.id, state: "assigned" };
  });
}
