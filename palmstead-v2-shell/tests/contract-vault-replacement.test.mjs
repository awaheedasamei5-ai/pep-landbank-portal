import assert from "node:assert/strict";
import { test } from "node:test";
import { findActiveContractForLead, listContractVaultRecords } from "../src/webnext/features/contracts/lib/contractVaultRecords.ts";

const generatedAt = "2026-12-14T10:00:00.000Z";
const removedAt = "2026-12-14T11:00:00.000Z";
const pdf = {
  id: "pdf-1", leadId: "buyer-a", clientName: "Synthetic Buyer", generatedAt,
  voidedAt: null, pdfStoragePath: "fixture/old-plot.pdf",
};
const log = {
  id: "log-1", leadId: "buyer-a", clientName: "Synthetic Buyer", createdAt: generatedAt,
  voidedAt: null, createdBy: "fixture-manager", createdByName: "Fixture Manager",
};

test("the Vault shows a same-day issuance log alongside its stored PDF", () => {
  const records = listContractVaultRecords([pdf], [log]);
  assert.deepEqual(records.map((r) => r.id), ["pdf-1", "log-1"]);
  assert.equal(records[0].pdfStoragePath, "fixture/old-plot.pdf");
  assert.equal(records[1].isLegacyRecord, true);
  assert.equal(records[1].pdfStoragePath, null);
});

test("removing only one record leaves the old issuance active in Pipeline", () => {
  const logOnly = listContractVaultRecords([{ ...pdf, voidedAt: removedAt }], [log]);
  assert.equal(findActiveContractForLead(logOnly, pdf.leadId)?.id, log.id);
  const pdfOnly = listContractVaultRecords([pdf], [{ ...log, voidedAt: removedAt }]);
  assert.equal(findActiveContractForLead(pdfOnly, pdf.leadId)?.id, pdf.id);
});

test("removing both old records lets the replacement proceed and preserves the audit history", () => {
  const records = listContractVaultRecords([{ ...pdf, voidedAt: removedAt }], [
    { ...log, voidedAt: removedAt, voidReason: "Allocation replaced" },
    { ...log, id: "unrelated-log", leadId: "buyer-b" },
  ]);
  assert.equal(findActiveContractForLead(records, pdf.leadId), undefined);
  assert.equal(findActiveContractForLead(records, "buyer-b")?.id, "unrelated-log");
  assert.equal(records.find((r) => r.id === log.id)?.voidReason, "Allocation replaced");
  assert.equal(records.find((r) => r.id === pdf.id)?.pdfStoragePath, "fixture/old-plot.pdf");
});
