"use client";

import type { Client, Lead } from '../../../types/domain';

// Historical identity used by Pipeline/site-visit recognition and legacy
// Customer 360 links. Do not change their operational matching or RLS here.
export function clientKey(name: string, contact: string): string {
  const digits = contact.replace(/\D/g, '').slice(-9);
  return `${name.trim().toLowerCase()}|${digits}`;
}

// Directory groups require a complete usable phone, not just a matching
// suffix. Normalize Ghana national/international formats together; for
// explicitly international numbers retain the entire country code and number.
// Syntax is not evidence of ownership; do not merge uncertain identities.
export function directoryPersonKey(name: string, contact: string): string | null {
  const normalized = name.trim().toLowerCase();
  const raw = contact.trim();
  if (!normalized || !raw || !/^\+?[\d\s().-]+$/.test(raw)) return null;
  const digits = raw.replace(/\D/g, '');
  const international = raw.startsWith('+') || digits.startsWith('00');
  const number = digits.startsWith('00') && !raw.startsWith('+') ? digits.slice(2) : digits;
  let complete: string | null = null;
  if (!international && /^0[235]\d{8}$/.test(number)) complete = '233' + number.slice(1);
  else if (!international && /^[235]\d{8}$/.test(number)) complete = '233' + number;
  else if (/^233[235]\d{8}$/.test(number)) complete = number;
  else if (international && /^[1-9]\d{7,14}$/.test(number) && !number.startsWith('233')) complete = number;
  return complete ? JSON.stringify([normalized, complete]) : null;
}

// New links carry an exact lead ID. A group remains accessible via any one
// of its member IDs, even when the representative or phone format changes.
export const directoryLeadKey = (leadId: string): string => `lead:${leadId}`;
export const directoryClientKey = (client: Client): string => directoryLeadKey(client.leadIds[0]);
export const directoryClientPath = (leadId: string): string => `/dashboard/clients/${encodeURIComponent(directoryLeadKey(leadId))}`;

export function resolveDirectoryClient(clients: Client[], key: string): { client?: Client; choices: Client[] } {
  if (key.startsWith('lead:')) return { client: clients.find(c => c.leadIds.includes(key.slice(5))), choices: [] };
  const matches = clients.filter(c => clientKey(c.name, c.contact) === key);
  if (matches.length === 1 && directoryPersonKey(matches[0].name, matches[0].contact)) return { client: matches[0], choices: [] };
  // A formerly ambiguous link may not identify a particular buyer. Even
  // if just one weak-contact record remains, require an explicit choice.
  return { choices: matches };
}

export function matchesUnlinkedDirectoryRecord(client: Client | undefined, name: string, contact: string): boolean {
  const identity = client && directoryPersonKey(client.name, client.contact);
  return !!identity && identity === directoryPersonKey(name, contact);
}

export function groupLeadsByClient(leads: Lead[]): Client[] {
  const map = new Map<string, Client>();

  for (const l of leads) {
    const personKey = directoryPersonKey(l.name, l.contact);
    const key = personKey ? `phone:${personKey}` : directoryLeadKey(l.id);
    const existing = map.get(key);
    if (existing) {
      existing.leadIds.push(l.id);
      existing.leadCount += 1;
      existing.totalValue += l.grandTotal;
      existing.totalPaid += l.amtPaid;
      if (l.date > existing.latestDate) existing.latestDate = l.date;
    } else {
      map.set(key, {
        name: l.name,
        contact: l.contact,
        leadIds: [l.id],
        leadCount: 1,
        totalValue: l.grandTotal,
        totalPaid: l.amtPaid,
        latestDate: l.date,
      });
    }
  }

  return [...map.values()].sort((a, b) => (b.latestDate ?? '').localeCompare(a.latestDate ?? '') || a.leadIds[0].localeCompare(b.leadIds[0]));
}
