import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {stripTypeScriptTypes} from "node:module";
import {test} from "node:test";
import assert from "node:assert/strict";
import {parseContractCediToPesewas} from "../src/webnext/features/contracts/lib/contractPaymentBasis.ts";
const source = readFileSync(new URL("../src/webnext/features/contracts/lib/contractLedgerFingerprint.ts", import.meta.url),"utf8").replace(/^import .*;$/gm,"").replace(/^export /gm,"");
const fingerprint = new Function("parseContractCediToPesewas",stripTypeScriptTypes(source)+";return fingerprintApprovedContractLedger;")(parseContractCediToPesewas);
const a = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const b = "cccccccc-cccc-4ccc-cccc-cccccccccccc";
const row = (id, amount, status="approved") => ({id,leadId:"fixture",amount,status});
test("Finance evidence hashes exact pesewas in database UUID order and ignores pending amounts", async ()=>{
  const result = await fingerprint({leadId:"fixture",completeness:"verified",rows:[row(b,2),row(a,"10000.25"),row("unused",99,"pending")]});
  assert.equal(result,createHash("sha256").update(a+":1000025\n"+b+":200").digest("hex"));
});
test("a wrong lead, unexpected approved ID or unverified Finance read cannot produce evidence", async()=>{
  const input={leadId:"fixture",completeness:"verified",rows:[]};
  await assert.rejects(fingerprint({...input,completeness:"unverified"}),/could not be verified/);
  await assert.rejects(fingerprint({...input,rows:[row("invalid",40)]}),/record changed/);
  await assert.rejects(fingerprint({...input,rows:[{...row(a,40),leadId:"another"}]}),/record changed/);
});
