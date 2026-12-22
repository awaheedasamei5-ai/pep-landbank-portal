import type { ContractGeneration } from "../../../types/domain";

/** Use the identifier printed in the saved PDF, not a lead or inventory field. */
export function issuedNovaPlotId(record: ContractGeneration): string | null {
  if (record.isLegacyRecord || !record.pdfStoragePath || record.templateId) return null;
  const { contractSite, registrationPlotId } = record.fieldValuesSnapshot;
  if (contractSite !== "nova-royal" || typeof registrationPlotId !== "string") return null;
  return registrationPlotId.trim() || null;
}

export function filterContractVaultRows(
  records: readonly ContractGeneration[],
  query: string,
  showRemoved: boolean,
): ContractGeneration[] {
  const needle = query.trim().toLowerCase();
  return records.filter((record) => {
    if (!showRemoved && record.voidedAt) return false;
    return !needle
      || record.clientName.toLowerCase().includes(needle)
      || !!issuedNovaPlotId(record)?.toLowerCase().includes(needle);
  });
}
