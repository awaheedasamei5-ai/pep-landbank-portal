import { normContact } from "../../webnext/shared/lib/format.ts";

type SearchableClient = { name: string; contact: string };

export function matchClients<T extends SearchableClient>(clients: readonly T[], input: string): T[] {
  const query = input.trim().toLowerCase();
  if (query.length < 2) return [];

  const digits = /^[+\d\s().-]+$/.test(query) ? normContact(query) : "";
  return clients.filter((client) => {
    if (client.name.toLowerCase().includes(query) || client.contact.toLowerCase().includes(query)) return true;
    if (digits.length < 2) return false;

    const phone = normContact(client.contact);
    if (phone.includes(digits)) return true;

    const national = /^(?:0|(?:00)?233)?(\d{9})$/.exec(phone)?.[1];
    return Boolean(national && [`0${national}`, `233${national}`, `00233${national}`].some((format) => format.includes(digits)));
  }).slice(0, 8);
}
