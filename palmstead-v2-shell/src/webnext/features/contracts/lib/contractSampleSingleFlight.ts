import type { SampleContractEstate } from "./contractSampleFiles";

export function createSamplePdfSingleFlight(build: (estate: SampleContractEstate) => Promise<ArrayBuffer>) {
  const inFlight = new Map<SampleContractEstate, Promise<ArrayBuffer>>();
  return function load(estate: SampleContractEstate): Promise<ArrayBuffer> {
    const existing = inFlight.get(estate);
    if (existing) return existing;
    const pending = Promise.resolve()
      .then(() => build(estate))
      .finally(() => { inFlight.delete(estate); });
    inFlight.set(estate, pending);
    return pending;
  };
}
