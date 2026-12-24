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

function setup(name, { failsAt, clientSms = true, existingContract = false, vaultError = false, contractAppearsDuringPreparation = false, demoMode = false, changedContact, contactLookupError = false, contactMissing = false, changedOwner = false, changedName = false } = {}) {
  const actions = [];
  let vaultChecks = 0;
  let currentLead = {id:lead.id, agent_key:lead.agent, name:lead.name, contact:lead.contact};
  const contactChecks = [];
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
    contractShareLinks: { async ensureForGeneration() {
      const token = await step("create share link", "fixture-token")();
      // Model a change committed while creation of the saved PDF link is pending.
      if (changedContact !== undefined) currentLead.contact = changedContact;
      if (changedOwner) currentLead.agent_key = "different-owner";
      if (changedName) currentLead.name = "Different client";
      return token;
    } },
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
    downloadBlob: () => { actions.push("download PDF"); if (failsAt === "download PDF") throw new Error("Local download error"); },
    arrayBufferToDataUri: () => { if (failsAt === "log conversion") throw new Error("Local log conversion error"); return "fixture PDF"; },
    useConfig: () => ({ data: { contractCoverImage: "fixture" } }),
    useQueryClient: () => ({ invalidateQueries() {} }),
    useLogDownload: () => () => { actions.push("log download"); if (failsAt === "log download") throw new Error("Local logging error"); },
    getDataSource: () => ds,
    getSupabaseClient: () => ({
      from(table) {
        assert.equal(table, "leads");
        const query = {
          select(columns) { assert.equal(columns,"id,agent_key,name,contact"); return query; },
          eq(column,value) { assert.equal(column,"id"); assert.equal(value,lead.id); return query; },
          is(column,value) { assert.equal(column,"deleted_at"); assert.equal(value,null); return query; },
          async maybeSingle() {
            contactChecks.push("fresh exact contact");
            if (contactLookupError) throw new Error("Synthetic lookup failure");
            return {data:contactMissing ? null : {...currentLead},error:null};
          },
        };
        return query;
      },
      async rpc(name, args) {
        if (name === "issue_reviewed_linked_contract") {
          assert.equal(args.p_lead_id, lead.id);
          assert.equal(args.p_agent_key, lead.agent);
          assert.equal(args.p_client_name, lead.name);
          assert.equal(args.p_pdf_path, "fixture/file.pdf");
          assert.ok(Array.isArray(args.p_content_snapshot));
          actions.push("atomic reviewed issuance");
          if (failsAt === "atomic reviewed issuance") return { error: new Error("Synthetic linked transaction failure") };
          if (failsAt === "missing generation") return { data: { id:"fixture-contract",lead_id:lead.id } };
          return { data: { id:"fixture-contract",lead_id:lead.id,issued_generation_id:"fixture-generation" },error:null };
        }
        assert.equal(name, "issue_pipeline_contract_checked");
        assert.equal(args.p_expected_version, 7);
        assert.equal(args.p_lead_id, lead.id);
        assert.equal(args.p_pdf_path, "fixture/file.pdf");
        actions.push("atomic issuance");
        if (failsAt === "atomic issuance") return {error: new Error("Synthetic uncertain transaction")};
        return {data: {generation_id: "fixture-generation", contract_id: "fixture-contract"}, error: null};
      },
    }),
    mapContractRow: (row) => ({ id: row.id }),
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
  return { actions, notices, contactChecks, generate: (input = {}) => mutation.mutationFn({ lead, contractSite: "royal-palm", contractRequestId: null, ...input }) };
}

test("a rejected Vault record prevents a template PDF and its download entry from escaping", async () => {
  const flow = setup("useGenerateContract", { failsAt: "record PDF", demoMode: true });
  await assert.rejects(flow.generate({ template }), (error) => error.name === "ContractIssuanceUnconfirmed" && error.cause?.message === "Synthetic failure at record PDF");
  assert.deepEqual(flow.actions, ["upload PDF", "record PDF"]);
});

test("template and standard downloads wait for the issuance log", async () => {
  for (const input of [{ template }, {}]) {
    const failed = setup("useGenerateContract", { failsAt: "log issuance", demoMode: true });
    await assert.rejects(failed.generate(input), (error) => error.name === "ContractIssuanceUnconfirmed" && error.cause?.message === "Synthetic failure at log issuance");
    assert.deepEqual(failed.actions, ["upload PDF", "record PDF", "log issuance"]);
    const success = setup("useGenerateContract", { demoMode: true });
    assert.equal((await success.generate(input)).contract.id, "fixture-contract");
    assert.deepEqual(success.actions, ["upload PDF", "record PDF", "log issuance", "download PDF", "log download"]);
  }
});

test("a walk-in keeps the issued PDF and requires no Pipeline issuance log", async () => {
  const flow = setup("useGenerateContract");
  assert.equal((await flow.generate({ template, isWalkIn: true })).contract, null);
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

test("reviewed linked template and standard issuance use one confirmed transaction before the download", async () => {
  for (const input of [{template},{}]) {
    const flow=setup("useGenerateContract");
    assert.equal((await flow.generate(input)).contract.id,"fixture-contract");
    assert.deepEqual(flow.actions,["upload PDF","atomic reviewed issuance","download PDF","log download"]);
  }
});
test("failed or incomplete linked transaction never downloads or logs a contract", async () => {
  for (const failsAt of ["atomic reviewed issuance","missing generation"]) {
    const flow=setup("useGenerateContract",{failsAt});
    await assert.rejects(flow.generate({template}),{name:"ContractIssuanceUnconfirmed"});
    assert.deepEqual(flow.actions,["upload PDF","atomic reviewed issuance"]);
  }
});

test("linked reviewed bytes and Finance/draft evidence pass together without non-atomic record writes", async () => {
  const actions=[];
  const pdf=new Blob(["exact fictional reviewed PDF"]);
  const workspaceIssueDraft={id:"fixture-draft",updatedAt:"2026-12-23T12:18:00.123456Z"};
  const payment={kind:"ready",source:"approved-ledger",state:"partial",totalPesewas:4000000,paidPesewas:1234567};
  const input={lead,contractSite:"royal-palm",payment,workspaceIssueDraft};
  const fieldValues={paymentSource:"approved-ledger",registrationPlotId:"fictional plot"};
  const reviewedDocument={pdf,filename:"fixture.pdf",fieldValues,contentSnapshot:[],inputKey:JSON.stringify(input)};
  const query=(table)=>({
    select(){return this},contains(){return this},eq(){return this},
    async maybeSingle(){return {data:table==="contract_generations"?null:{id:workspaceIssueDraft.id,updated_at:workspaceIssueDraft.updatedAt,lead_id:lead.id}}}
  });
  const mutation=loadMutation("useGenerateContract",{
    useCanFulfilContracts:()=>true,useCanAdministerContracts:()=>true,
    useSessionStore:select=>select({profile}),useConfig:()=>({data:{}}),
    useQueryClient:()=>({invalidateQueries(){}}),useLogDownload:()=>()=>actions.push("log download"),
    arrayBufferToDataUri:()=>"fixture PDF",downloadBlob:file=>{assert.equal(file,pdf);actions.push("download");},
    prepareStandardContractPdf:()=>assert.fail("Do not render over reviewed bytes."),
    getDataSource:()=>({contractGenerations:{uploadPdf:async(_,file)=>{assert.equal(file,pdf);actions.push("upload");return "fixture-path";}}}),
    readContractLedgerForReview:async()=>({fictional:true}),resolveContractPayment:()=>payment,sameContractPayment:()=>true,
    fingerprintApprovedContractLedger:async()=>"fictional-fingerprint",
    getSupabaseClient:()=>({from:query,rpc:async(name,args)=>{
      assert.equal(name,"issue_reviewed_linked_contract");
      assert.deepEqual(args.p_field_values,{...fieldValues,paymentApprovedFingerprint:"fictional-fingerprint",paymentApprovedPesewas:"1234567",issuanceWorkspaceDraftId:workspaceIssueDraft.id,issuanceWorkspaceDraftUpdatedAt:workspaceIssueDraft.updatedAt});
      assert.equal(args.p_pdf_path,"fixture-path");actions.push("atomic issuance");
      return {data:{id:"fixture-log",lead_id:lead.id,issued_generation_id:"fixture-generation"}};
    }}),
    mapContractRow:row=>({id:row.id}),
  });
  await mutation.mutationFn({...input,reviewedDocument});
  assert.deepEqual(actions,["upload","atomic issuance","download","log download"]);
});

test("acknowledged linked and walk-in issuance stays confirmed when browser download cannot start", async () => {
  for (const isWalkIn of [false,true]) {
    const flow=setup("useGenerateContract",{failsAt:"download PDF"});
    const result=await flow.generate({isWalkIn});
    assert.equal(result.generationId,"fixture-generation");
    assert.equal(result.downloadRequested,false);
    assert.deepEqual(flow.actions,isWalkIn?["upload PDF","record PDF","download PDF"]:["upload PDF","atomic reviewed issuance","download PDF"]);
  }
});
test("download-log conversion or logging failures do not request another issuance or mark download failed", async () => {
  for (const failsAt of ["log conversion","log download"]) {
    const flow=setup("useGenerateContract",{failsAt});
    const result=await flow.generate();
    assert.equal(result.generationId,"fixture-generation");
    assert.equal(result.downloadRequested,true);
    assert.deepEqual(flow.actions,failsAt==="log conversion"?["upload PDF","atomic reviewed issuance","download PDF"]:["upload PDF","atomic reviewed issuance","download PDF","log download"]);
  }
});

test("confirmed issuance with a failed browser download keeps Generate closed and opens the exact Vault copy", () => {
  const source=readFileSync(new URL("../src/webnext/features/contracts/screens/ContractGeneratorScreen.tsx",import.meta.url),"utf8");
  const code=source.slice(source.indexOf("  function generateNow()"),source.indexOf("  function confirmNoIssuedCopy()"));
  for (const cleanupFails of [false,true]) {
    const actions=[];let mutationCallback;
    const scope={
      issueInFlight:{current:false},previewRequest:null,issuanceUnconfirmed:false,issueMarker:null,
      readDraftIssueMarker:()=>null,issueMarkerKey:"fictional-marker",documentReady:true,confirmedReview:true,
      reviewed:{document:{}},previewPending:false,generate:{isPending:false,mutate:(_,cb)=>{actions.push("generate");mutationCallback=cb;}},
      writeDraftIssueMarker:(_,state)=>actions.push("marker:"+state),input:{},ContractIssuanceUnconfirmed:class extends Error{},
      setIssueMarker:state=>actions.push("state:"+state),setReviewed:()=>{},setApprovedReview:()=>{},
      setDownloadRecoveryHref:href=>actions.push("recovery:"+href),
      router:{replace:href=>actions.push("open:"+href)},resumeDraftId:"fictional-draft",savedIdentity:{updatedAt:"fictional-version"},
      deletePrivateDraft:{mutate:(_,cb)=>{actions.push("clear draft");cleanupFails?cb.onError():cb.onSuccess();}},
      deleteDraft:{},setDraftCleanupFailed:()=>actions.push("cleanup failed"),
    };
    const run=new Function(...Object.keys(scope),stripTypeScriptTypes(code)+";return generateNow;")(...Object.values(scope));
    run();run();
    mutationCallback.onSuccess({generationId:"exact-fixture-generation",downloadRequested:false});
    run();
    const url="/dashboard/contract-of-sale/vault?generation=exact-fixture-generation";
    assert.equal(actions.filter(x=>x==="generate").length,1);
    assert.ok(actions.includes("state:issued"));
    assert.ok(actions.includes("marker:issued"));
    assert.ok(actions.includes("recovery:"+url));
    assert.equal(actions.includes("open:"+url),!cleanupFails);
    assert.equal(actions.includes("cleanup failed"),cleanupFails);
  }
});


test("Pipeline delivery holds after the saved client's contact or identity changes during link creation", async () => {
  for (const options of [{changedContact:"new-fixture-client"},{changedContact:""},{contactLookupError:true},{contactMissing:true},{changedOwner:true},{changedName:true}]) {
    const flow=setup("useSendContractToClient",options);
    const result=await flow.generate();
    assert.equal(result.deliveryHeld,true);
    assert.equal(result.smsOk,false);
    assert.equal(result.generationId,"fixture-generation");
    assert.deepEqual(flow.actions,["upload PDF","atomic issuance","create share link"]);
    assert.deepEqual(flow.contactChecks,["fresh exact contact"]);
    assert.match(flow.notices[0],/Client SMS held because the current contact could not be verified/);
  }
});

test("unchanged verified Pipeline contact keeps the existing SMS and Management notification flow", async () => {
  const flow=setup("useSendContractToClient");
  const result=await flow.generate();
  assert.equal(result.deliveryHeld,false);
  assert.equal(result.smsOk,true);
  assert.deepEqual(flow.contactChecks,["fresh exact contact"]);
  assert.deepEqual(flow.actions,["upload PDF","atomic issuance","create share link","send SMS to fixture-client","send SMS to fixture-manager"]);
});
