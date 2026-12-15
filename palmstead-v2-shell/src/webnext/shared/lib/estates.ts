export const ESTATES = {
  'royal-palm': { name: 'Royal Palm Enclave', visitDestination: 'Royal Palm Enclave, Tsopoli' },
  'nova-royal': { name: 'Nova Royal Enclave', visitDestination: 'Nova Royal Enclave', quotationAccent: '#173A62' },
} as const;

export type EstateKey = keyof typeof ESTATES;
export const ESTATE_KEYS = ['royal-palm', 'nova-royal'] as const satisfies readonly EstateKey[];
export const VISIT_DESTINATIONS = [ESTATES['royal-palm'].visitDestination, ESTATES['nova-royal'].visitDestination] as const;

export function visitEstateName(value: string): string | undefined {
  const cleaned = value.trim().toLowerCase();
  return ESTATE_KEYS.map(key => ESTATES[key]).find(estate =>
    [estate.name, estate.visitDestination, visitDestinationLabel(estate.visitDestination)].some(label => label.toLowerCase() === cleaned)
  )?.name;
}

// Keep existing booking values stable for historical rows and API writes.
export function visitDestinationLabel(value: string): string {
  const cleaned = value.trim().toLowerCase();
  return cleaned === ESTATES['nova-royal'].visitDestination.toLowerCase() ||
    cleaned === 'nova royale enclave' ? 'Nova Royale Enclave' : value;
}
