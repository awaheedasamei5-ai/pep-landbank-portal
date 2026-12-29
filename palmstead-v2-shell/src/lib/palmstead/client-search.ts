import { normContact } from "../../webnext/shared/lib/format.ts";

type SearchableClient = { name: string; contact: string };

function normalizedName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

function ghanaNationalNumber(phone: string): string | undefined {
  return /^(?:0|(?:00)?233)?(\d{9})$/.exec(phone)?.[1];
}

export function matchClients<T extends SearchableClient>(clients: readonly T[], input: string): T[] {
  const query = input.trim().toLowerCase();
  if (query.length < 2) return [];

  const nameQuery = normalizedName(query);
  const digits = /^[+\d\s().-]+$/.test(query) ? normContact(query) : "";
  const queryNational = ghanaNationalNumber(digits);
  const exact: T[] = [];
  const partial: T[] = [];

  // Rank before the result limit, retaining input order among ties. A name
  // or number may identify multiple leads; only the user's selection opens
  // a record. Do not promote a short partial number as an exact full phone.
  for (const client of clients) {
    const phone = digits.length >= 2 ? normContact(client.contact) : "";
    const national = ghanaNationalNumber(phone);
    if (normalizedName(client.name) === nameQuery ||
        (digits.length >= 7 && phone === digits) ||
        (queryNational !== undefined && national === queryNational)) {
      if (exact.length < 8) exact.push(client);
      continue;
    }
    if (partial.length >= 8) continue;
    if (client.name.toLowerCase().includes(query) || client.contact.toLowerCase().includes(query) ||
        (digits.length >= 2 && (phone.includes(digits) ||
          (national && [`0${national}`, `233${national}`, `00233${national}`].some(format => format.includes(digits)))))) {
      partial.push(client);
    }
  }
  return [...exact, ...partial].slice(0, 8);
}
