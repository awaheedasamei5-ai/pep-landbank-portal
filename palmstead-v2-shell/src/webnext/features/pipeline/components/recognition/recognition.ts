export type RecognitionLead = {
  id: string;
  name: string;
  contact: string;
  agent: string;
  clientNo?: string | null;
  plotType?: string | null;
  date?: string | null;
  deletedAt?: string | null;
};

function words(value: string) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim()
    .toLocaleLowerCase().replace(/\s+/g, ' ');
}

export function recognitionQuery(value: string) {
  return words(value).slice(0, 70);
}

/** Build a bounded literal name fragment; never accept SQL or PostgREST wildcards. */
export function recognitionNamePattern(input: string): string | null {
  const query = input.trim().slice(0, 70).replace(/\s+/g, ' ');
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} '.’-]*$/u.test(query)) return null;
  // Keep the first-letter name-prefix search separate from the bounded word-prefix lookup.
  return Array.from(query).length === 1 ? `${query}%` : `%${query}%`;
}

/** Only one literal letter can add a separately capped word-prefix search. */
export function recognitionSingleLetterWordPattern(input: string): string | null {
  const letter = input.trim();
  return /^\p{L}$/u.test(letter) ? `% ${letter}%` : null;
}

/** Matching never expands the owner set; preserve separate deals with the same name. */
export function recognizeClients(leads: readonly RecognitionLead[], input: string, allowedOwner: string) {
  const query = recognitionQuery(input);
  if (!allowedOwner || !/[\p{L}\p{N}]/u.test(query)) return [];
  const digits = query.replace(/\D/g, '');
  const phoneQuery = digits.length >= 2 && /^[+\d ().-]+$/.test(query);
  const seen = new Set<string>();
  return leads.flatMap((lead) => {
    if (lead.agent !== allowedOwner || !lead.id || lead.deletedAt || !lead.name.trim() || !lead.contact.trim() || seen.has(lead.id)) return [];
    const name = words(lead.name);
    const phone = lead.contact.replace(/\D/g, '');
    const rank = name === query ? 0 : name.startsWith(query) ? 1
      : name.split(' ').some((word) => word.startsWith(query)) ? 2
      : query.length >= 2 && name.includes(query) ? 3
      : phoneQuery && phone.includes(digits) ? 4 : -1;
    if (rank < 0) return [];
    seen.add(lead.id);
    return [{ lead, rank }];
  }).sort((a, b) => a.rank - b.rank || b.lead.date?.localeCompare(a.lead.date ?? '') || a.lead.name.localeCompare(b.lead.name))
    .slice(0, 6).map(({ lead }) => lead);
}

export function safeOwner(viewer: string, role: string | undefined, target: string | undefined) {
  if (!viewer) return '';
  const owner = target || viewer;
  return owner === viewer || owner === 'company' || role === 'manager' ? owner : '';
}

export function maskedPhone(value: string) {
  const digits = value.replace(/\D/g, '');
  return digits.length >= 4 ? `Phone ending ${digits.slice(-4)}` : 'Contact on file';
}
