import assert from "node:assert/strict";
import { test } from "node:test";
import { filterContractVaultRows, issuedNovaPlotId } from "../src/webnext/features/contracts/lib/contractVaultSearch.ts";

const original = { id: "original", clientName: "Sample Buyer", templateId: null, pdfStoragePath: "original.pdf",
  fieldValuesSnapshot: { contractSite: "nova-royal", registrationPlotId: "NR-A/014" }, voidedAt: "2026-12-22" };
const correction = { ...original, id: "correction", pdfStoragePath: "correction.pdf", voidedAt: null,
  fieldValuesSnapshot: { ...original.fieldValuesSnapshot, registrationPlotId: "NR-B/015", revisionOfGenerationId: "original" } };
const lookalikes = [
  { ...correction, id: "draft", pdfStoragePath: null },
  { ...correction, id: "historic", isLegacyRecord: true },
  { ...correction, id: "royal", fieldValuesSnapshot: { ...correction.fieldValuesSnapshot, contractSite: "royal-palm" } },
  { ...correction, id: "custom", templateId: "other" },
  { ...correction, id: "blank", fieldValuesSnapshot: { contractSite: "nova-royal", registrationPlotId: " " } },
];
const rows = [correction, ...lookalikes, original];

test("Nova Plot ID search uses the issued PDF snapshot and still excludes removed originals", () => {
  assert.deepEqual(filterContractVaultRows(rows, " nr-b/015 ", false), [correction]);
  assert.deepEqual(filterContractVaultRows(rows, "NR-A/014", false), []);
  assert.deepEqual(filterContractVaultRows(rows, "NR-A/014", true), [original]);
  assert.equal(issuedNovaPlotId(correction), "NR-B/015");
  assert.deepEqual(lookalikes.map(issuedNovaPlotId), [null, null, null, null, null]);
});

test("name and empty searches preserve the active/removed filters and order", () => {
  assert.deepEqual(filterContractVaultRows(rows, "sample BUYER", true), rows);
  assert.deepEqual(filterContractVaultRows(rows, "", false), rows.slice(0, -1));
  assert.deepEqual(filterContractVaultRows(rows, "unmatched", true), []);
});
