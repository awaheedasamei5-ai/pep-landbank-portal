import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import { isCatalogSalesPlotType } from "../src/webnext/shared/lib/plotSizeCatalog.ts";

function loadMutation(name, dependencies) {
  const moduleName = name === "useGenerateContract" ? "useContracts" : name;
  const filename = new URL(`../src/webnext/features/contracts/hooks/${moduleName}.ts`, import.meta.url);
  const source = readFileSync(filename, "utf8")
    .replace(/^import .*;$/gm, "")
    .replace(/^export /gm, "");
  const mocks = { isCatalogSalesPlotType, useMutation: (mutation) => mutation, ...dependencies };
  return new Function(...Object.keys(mocks), `${stripTypeScriptTypes(source)}; return ${name}();`)(...Object.values(mocks));
}

const lead = { id: "buyer-1", agent: "fixture-agent", name: "Synthetic Buyer", contact: "fixture-client", version: 7 };
const profile = { key: "fixture-staff", name: "Fixture Staff" };
const template = { content: [], templateName: "Fixture Template", templateVersionId: "fixture-version" };

function setup(name, { failsAt, clientSms = true, existingContract = false, vaultError = false, contractAppearsDuringPreparation = false, demoMode = false } = {}) {
  const actions = [];
  let vaultChecks = 0;
  const step = (event, result) => async () => {
    actions.push(event);
    if (event === failsAt) throw new Error(`Synthetic failure at ${event}`);
    return result;
  };
  const notices = [];
  const ds = {
    contracts: { list: async () => [], create: step("log issuance", { id: "fixture-contract" }) },
    contractGenerations: { list: async () => [], uploadPdf: step("upload PDF", "fixture/file.pdf"), create: step("record PDF", { id: "fixture-generation" }) },
    contractStyleSettings: { get: async () => ({}) },
    contractRequests: { list: async () => [], markGenerated: step("complete request") },
    contractShareLinks: { ensureForGeneration: step("create share link", "fixture-token") },
    notifications: { async notify(_key, _name, _managers, message) { notices.push(message); } },
    staff: { list: async () => [{ key: "manager", role: "manager", phone: "fixture-manager" }] },
    sms: {
      async send(recipient) {
        const event = `send SMS to ${recipient}`;
        actions.push(event);
        if (event === failsAt) throw new Error("Synthetic provider timeout");
        return recipient === lead.contact ? clientSms : true;
      },
    },
  };
  const doc = {
    save() { actions.push("download PDF"); },
    output(kind) { return kind === "blob" ? new Blob(["synthetic PDF"]) : "fixture PDF"; },
  };
  const mutation = loadMutation(name, {
    useSessionStore: (select) => select({ profile, demoMode }),
    useCanFulfilContracts: () => true,
    useCanAdministerContracts: () => true,
    downloadBlob: () => actions.push("download PDF"),
    arrayBufferToDataUri: () => "fixture PDF",
    useConfig: () => ({ data: { contractCoverImage: "fixture" } }),
    useQueryClient: () => ({ invalidateQueries() {} }),
    useLogDownload: () => () => actions.push("log download"),
    getDataSource: () => ds,
    getSupabaseClient: () => ({
      async rpc(name, args) {
        assert.equal(name, "issue_pipeline_contract_checked");
        assert.equal(args.p_expected_version, 7);
        assert.equal(args.p_lead_id, lead.id);
        assert.equal(args.p_pdf_path, "fixture/file.pdf");
        actions.push("atomic issuance");
        if (failsAt === "atomic issuance") return {error: new Error("Synthetic uncertain transaction")};
        return {data: {generation_id: "fixture-generation", contract_id: "fixture-contract"}, error: null};
      },
    }),
    hasActiveContractForLead: async (_client, leadId) => {
      assert.equal(leadId, lead.id);
      if (vaultError) throw new Error("The client's Contract Vault could not be verified.");
      vaultChecks += 1;
      return existingContract || (contractAppearsDuringPreparation && vaultChecks > 1);
    },
    contractFilename: () => "fixture.pdf",
    buildContractFromSections: () => doc,
    prepareStandardContractPdf: async () => doc,
    resolveContractFields: () => ({}),
    resolveSections: () => [],
    findUnresolvedTokens: () => [],
    resolvePipelineContractRequest: () => ({ request: null }),
    listContractVaultRecords: () => [],
    findActiveContractForLead: () => undefined,
    friendlyErrorObj: (message) => new Error(message),
    APP_ORIGIN: "https://fixture.example",
  });
  return { actions, notices, generate: (input = {}) => mutation.mutationFn({ lead, contractSite: "royal-palm", contractRequestId: null, ...input }) };
}

test("a rejected Vault record prevents a template PDF and its download entry from escaping", async () => {
  const flow = setup("useGenerateContract", { failsAt: "record PDF" });
  await assert.rejects(flow.generate({ template }), (error) => error.name === "ContractIssuanceUnconfirmed" && error.cause?.message === "Synthetic failure at record PDF");
  assert.deepEqual(flow.actions, ["upload PDF", "record PDF"]);
});

test("template and standard downloads wait for the issuance log", async () => {
  for (const input of [{ template }, {}]) {
    const failed = setup("useGenerateContract", { failsAt: "log issuance" });
    await assert.rejects(failed.generate(input), (error) => error.name === "ContractIssuanceUnconfirmed" && error.cause?.message === "Synthetic failure at log issuance");
    assert.deepEqual(failed.actions, ["upload PDF", "record PDF", "log issuance"]);
    const success = setup("useGenerateContract");
    assert.equal((await success.generate(input)).id, "fixture-contract");
    assert.deepEqual(success.actions, ["upload PDF", "record PDF", "log issuance", "download PDF", "log download"]);
  }
});

test("a walk-in keeps the issued PDF and requires no Pipeline issuance log", async () => {
  const flow = setup("useGenerateContract");
  assert.equal(await flow.generate({ template, isWalkIn: true }), null);
  assert.deepEqual(flow.actions, ["upload PDF", "record PDF", "download PDF", "log download"]);
});

test("an unconfirmed client SMS keeps the issued link and informs Management without a success SMS", async () => {
  for (const options of [{ clientSms: false }, { failsAt: "send SMS to fixture-client" }]) {
    const flow = setup("useSendContractToClient", options);
    const result = await flow.generate();
    assert.equal(result.smsOk, false);
    assert.equal(result.link, "https://fixture.example/contract/fixture-token");
    assert.deepEqual(flow.actions, ["upload PDF", "atomic issuance", "create share link", "send SMS to fixture-client"]);
    assert.match(flow.notices[0], /Client SMS could not be confirmed/);
  }
});

test("accepted client SMS gives Management an acceptance notice after recording the issuance", async () => {
  const flow = setup("useSendContractToClient");
  assert.equal((await flow.generate()).smsOk, true);
  assert.deepEqual(flow.actions.slice(-3), ["create share link", "send SMS to fixture-client", "send SMS to fixture-manager"]);
  assert.match(flow.notices[0], /SMS provider accepted/);
});

test("a failed share-link creation never starts a client or Management SMS", async () => {
  const flow = setup("useSendContractToClient", { failsAt: "create share link" });
  await assert.rejects(flow.generate(), /The contract was saved.*Get download link/);
  assert.deepEqual(flow.actions, ["upload PDF", "atomic issuance", "create share link"]);
  assert.deepEqual(flow.notices, []);
});

test("a reviewed PDF is exactly the file stored and downloaded; an edited input must be reviewed again", async () => {
  const actions = [];
  const pdf = new Blob(["the reviewed fixture"]);
  const profile = { key: "manager", name: "Fixture Manager" };
  const input = { lead, contractSite: "royal-palm", isWalkIn: true };
  const mutation = loadMutation("useGenerateContract", {
    useCanFulfilContracts: () => true, useCanAdministerContracts: () => true,
    useSessionStore: (select) => select({profile}), useConfig: () => ({data:{}}),
    useQueryClient: () => ({invalidateQueries(){}}),
    useLogDownload: () => () => actions.push("log download"),
    arrayBufferToDataUri: () => "fixture PDF",
    downloadBlob: (file) => { assert.equal(file, pdf); actions.push("download"); },
    prepareStandardContractPdf: () => assert.fail("Do not render over reviewed bytes."),
    getDataSource: () => ({
      contractGenerations: {
        uploadPdf: async (_,file) => { assert.equal(file, pdf); actions.push("upload"); return "fixture-path"; },
        create: async () => { actions.push("record"); return {id:"fixture"}; },
      },
    }),
  });
  const reviewedDocument = {pdf, filename:"fixture.pdf", fieldValues:{}, contentSnapshot:[], inputKey:JSON.stringify(input)};
  await assert.rejects(mutation.mutationFn({...input, lead:{...lead, name:"Changed"}, reviewedDocument}), /changed after review/);
  assert.deepEqual(actions,[]);
  await mutation.mutationFn({...input, reviewedDocument});
  assert.deepEqual(actions,["upload","record","download","log download"]);
});

test("an upload failure remains a normal error because no Vault insertion was attempted", async () => {
  const flow = setup("useGenerateContract", { failsAt: "upload PDF" });
  await assert.rejects(flow.generate(), { name: "Error", message: "Synthetic failure at upload PDF" });
  assert.deepEqual(flow.actions, ["upload PDF"]);
});

test("an active older Vault record or an unverifiable lead lookup blocks Pipeline issuance and all texts", async () => {
  for (const options of [{existingContract:true},{vaultError:true},{contractAppearsDuringPreparation:true}]) {
    const flow=setup("useSendContractToClient",options);
    await assert.rejects(flow.generate(), /already has an issued contract|could not be verified/);
    assert.deepEqual(flow.actions,[]);
  }
});

test("an unconfirmed atomic Pipeline issuance never shares or texts a contract", async () => {
  const flow=setup("useSendContractToClient",{failsAt:"atomic issuance"});
  await assert.rejects(flow.generate(), /Contract issuance was not confirmed.*Contract Vault/);
  assert.deepEqual(flow.actions,["upload PDF","atomic issuance"]);
});
test("demo Pipeline uses its existing local issuance workflow", async () => {
  const flow=setup("useSendContractToClient",{demoMode:true});
  await flow.generate();
  assert.deepEqual(flow.actions.slice(0,4),["upload PDF","record PDF","log issuance","create share link"]);
});
