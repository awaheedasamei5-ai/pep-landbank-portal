import type { Contract, ContractGeneration } from "../../../types/domain";

// Historical rows have no reliable common identifier. Keep both record
// types available so a manager can remove each one from active issuance.
export function listContractVaultRecords(
  generations: readonly ContractGeneration[],
  contracts: readonly Contract[],
): ContractGeneration[] {
  const legacyAsGenerations: ContractGeneration[] = contracts.map((c) => ({
    isLegacyRecord: true,
    id: c.id,
    contractRequestId: null,
    leadId: c.leadId,
    clientName: c.clientName,
    templateId: null,
    templateVersionId: null,
    versionNumberSnapshot: null,
    contentSnapshot: [],
    fieldValuesSnapshot: {},
    pdfStoragePath: null,
    generatedBy: c.createdBy,
    generatedByName: c.createdByName,
    generatedAt: c.createdAt,
    voidedAt: c.voidedAt,
    voidedBy: c.voidedBy,
    voidReason: c.voidReason,
  }));

  return [...generations, ...legacyAsGenerations].sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
}

export function findActiveContractForLead(
  records: readonly ContractGeneration[],
  leadId: string,
): ContractGeneration | undefined {
  return records.find((record) => record.leadId === leadId && !record.voidedAt);
}
