export const CONTRACT_SAMPLE_FILES = [
  { estate: "royal-palm", label: "Royal Palm Enclave", filename: "Royal-Palm-Enclave-Sample-Contract-DRAFT.pdf" },
  { estate: "nova-royal", label: "Nova Royale Enclave", filename: "Nova-Royale-Enclave-Sample-Contract-DRAFT.pdf" },
] as const;

export function sampleContractEstate(value: string) {
  return CONTRACT_SAMPLE_FILES.find(sample => sample.estate === value)?.estate ?? null;
}

export type SampleContractEstate = (typeof CONTRACT_SAMPLE_FILES)[number]["estate"];

export function sampleContractFilename(estate: SampleContractEstate) {
  return CONTRACT_SAMPLE_FILES.find(sample => sample.estate === estate)!.filename;
}
