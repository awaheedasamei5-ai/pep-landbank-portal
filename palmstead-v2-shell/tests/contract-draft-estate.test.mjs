import { strict as assert } from "node:assert";
import { test } from "node:test";
import { prepareContractDraftEstateSave, readContractDraftEstate } from "../src/webnext/features/contracts/lib/contractDraftEstate.ts";

const draft = { id: "fixture", leadId: "buyer", createdBy: "staff", updatedAt: "2026-12-14T06:00:00Z", fieldValues: { otherSetting: "keep", contractSite: "royal-palm" } };
test("old or invalid saved estate stays blank", () => {
  assert.equal(readContractDraftEstate(), "");
  assert.equal(readContractDraftEstate({ contractSite: "unknown" }), "");
  assert.equal(readContractDraftEstate({ contractSite: "nova-royal" }), "nova-royal");
  assert.equal(readContractDraftEstate({ contractSite: "royal-palm" }), "royal-palm");
});
test("saving an estate preserves the other fields and requires the original owner, client and version", () => {
  const save = prepareContractDraftEstateSave(draft, "staff", "nova-royal");
  assert.deepEqual(save, { id: "fixture", patch: { fieldValues: { otherSetting: "keep", contractSite: "nova-royal" } },
    expected: { createdBy: "staff", leadId: "buyer", updatedAt: "2026-12-14T06:00:00Z" } });
  assert.equal(draft.fieldValues.contractSite, "royal-palm");
});
test("estate save rejects missing client, other owner and invalid estate", () => {
  assert.throws(() => prepareContractDraftEstateSave({ ...draft, leadId: null }, "staff", "nova-royal"));
  assert.throws(() => prepareContractDraftEstateSave(draft, "another", "nova-royal"));
  assert.throws(() => prepareContractDraftEstateSave(draft, "staff", ""));
});
