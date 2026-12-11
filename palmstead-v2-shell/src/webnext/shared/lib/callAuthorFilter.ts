import type { ActivityLogEntry } from "../../types/domain";

type StaffOption = { key: string; name: string };

/** Build options from the authorized directory and history; never match by display name. */
export function callAuthorOptions(staff: readonly StaffOption[], activity: readonly ActivityLogEntry[]): StaffOption[] {
  const byKey = new Map(staff.filter(person => person.key).map(person => [person.key, person]));
  for (const entry of activity) {
    if (entry.agentKey && !byKey.has(entry.agentKey)) {
      byKey.set(entry.agentKey, { key: entry.agentKey, name: entry.agentName || "Unknown staff" });
    }
  }
  const people = [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  const totals = new Map<string, number>();
  const position = new Map<string, number>();
  for (const person of people) totals.set(person.name, (totals.get(person.name) ?? 0) + 1);
  return people.map(person => {
    if (totals.get(person.name) === 1) return person;
    const index = (position.get(person.name) ?? 0) + 1;
    position.set(person.name, index);
    return { ...person, name: `${person.name} (${index})` };
  });
}

export function matchesCallAuthor(entry: Pick<ActivityLogEntry, "agentKey">, staffKey?: string): boolean {
  return !staffKey || entry.agentKey === staffKey;
}
