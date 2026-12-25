import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";

import { reconcileMixedQuote } from "../src/webnext/features/quotation/lib/mixedQuotation.ts";
import {
  prepareMixedQuoteOriginal,
  verifyMixedQuoteOriginal,
} from "../src/webnext/features/quotation/lib/mixedQuoteOriginal.ts";
import { assertNewQuotationReconciles } from "../src/webnext/features/quotation/lib/quotationExportCheck.ts";
import { visitEstateName } from "../src/webnext/shared/lib/estates.ts";

const resolution = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith("/mixedQuoteSnapshot.ts") && specifier === "./mixedQuotation") {
      return next("./mixedQuotation.ts", context);
    }
    return next(specifier, context);
  },
});
const { decodeMixedSnapshot, makeMixedSnapshot } = await import(
  "../src/webnext/features/quotation/lib/mixedQuoteSnapshot.ts"
).finally(() => resolution.deregister());

const lines = [
  { label: "Standard", quantity: "2", unitPrice: "100.00", discountPerPlot: "1.25" },
  { label: "Corner", quantity: "1", unitPrice: "125.01", discountPerPlot: "" },
];
const equal = { mode: "equal", months: 3, deposit: "100.00", financeCharge: "10.00", amounts: [] };
const client = { name: "Synthetic Client", contact: " 0240000000 ", email: "", address: "" };

test("cash quote applies each discount to the quantity on its own plot line", () => {
  const quote = reconcileMixedQuote(lines, { mode: "cash" });
  assert.deepEqual(quote.lines.map((line) => line.net), [19750n, 12501n]);
  assert.equal(quote.gross, 32501n);
  assert.equal(quote.discount, 250n);
  assert.equal(quote.grandTotal, 32251n);
  assert.deepEqual(quote.installments, []);
});

test("equal installments allocate the extra pesewa and close at zero", () => {
  const quote = reconcileMixedQuote(lines, equal);
  assert.equal(quote.grandTotal, 33251n);
  assert.deepEqual(quote.installments, [
    { month: 1, amount: 7751n, remaining: 15500n },
    { month: 2, amount: 7750n, remaining: 7750n },
    { month: 3, amount: 7750n, remaining: 0n },
  ]);
});

test("percentage deposits use the selected interest basis and round to a pesewa", () => {
  const payment = { ...equal, percentDeposit: { percent: "50", includeInterest: false } };
  assert.equal(reconcileMixedQuote(lines, payment).deposit, 16126n);
  assert.equal(reconcileMixedQuote(lines, {
    ...payment,
    percentDeposit: { ...payment.percentDeposit, includeInterest: true },
  }).deposit, 16626n);
});

test("manual installments accept a deferred month and reject an unbalanced schedule", () => {
  const manual = { ...equal, mode: "manual", amounts: ["0", "100.00", "132.51"] };
  assert.equal(reconcileMixedQuote(lines, manual).installments.at(-1).remaining, 0n);
  assert.throws(() => reconcileMixedQuote(lines, { ...manual, amounts: ["0", "100.00", "132.50"] }), /short/);
  assert.throws(() => reconcileMixedQuote(lines, { ...manual, amounts: ["0", "100.00", "132.52"] }), /over/);
});

test("saving and reopening a Nova quote preserves every amount and the estate", () => {
  const quote = reconcileMixedQuote(lines, equal);
  const saved = makeMixedSnapshot(quote, client, "nova-royal");
  const reopened = decodeMixedSnapshot(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(reopened.quote, quote);
  assert.equal(reopened.estate, "nova-royal");
  assert.equal(reopened.client.contact, "0240000000");
  assert.throws(() => decodeMixedSnapshot({ ...saved, installments_minor: ["1", "2", "3"] }), /short/);
});

test("saved original PDF bytes reopen and the integrity check rejects mismatched bytes", async () => {
  const fixture = new TextEncoder().encode("%PDF-1.7\nSynthetic quotation\n%%EOF").buffer;
  const { hex, sha256 } = await prepareMixedQuoteOriginal(fixture);
  assert.deepEqual(await verifyMixedQuoteOriginal(hex, sha256), fixture);
  const other = await prepareMixedQuoteOriginal(
    new TextEncoder().encode("%PDF-1.7\nAnother synthetic quotation\n%%EOF").buffer,
  );
  await assert.rejects(verifyMixedQuoteOriginal(other.hex, sha256), /did not pass verification/);
});

test("new exports require balanced totals and an accurate closing balance", () => {
  const totals = {
    listTotal: 105, discountTotal: 5, net: 100, interestTotal: 5,
    grand: 105, deposit: 55, balance: 50, planMonths: 1,
    schedule: [{ month: 1, opening: 50, payment: 50, closing: 0 }],
  };
  assert.doesNotThrow(() => assertNewQuotationReconciles(totals));
  assert.throws(() => assertNewQuotationReconciles({
    ...totals,
    schedule: [{ ...totals.schedule[0], closing: 0.01 }],
  }), /does not balance/);
});

test("Site Visits recognize the existing destination and Nova estate name", () => {
  assert.equal(visitEstateName("Royal Palm Enclave, Tsopoli"), "Royal Palm Enclave");
  assert.equal(visitEstateName(" nova royal enclave "), "Nova Royal Enclave");
  assert.equal(visitEstateName("Unlisted destination"), undefined);
});

const screen = readFileSync(new URL("../src/webnext/features/quotation/screens/MixedQuotationScreen.tsx", import.meta.url), "utf8");
const saveHandler = screen.slice(screen.indexOf("  async function saveProposal(){"), screen.indexOf("  function patch("));
function proposalFixture() {
  const leadId="synthetic-lead";
  const scope="synthetic-scope";
  const makeQuote=(price)=>reconcileMixedQuote([
    {label:"70 × 70 ft",quantity:"1",unitPrice:price,discountPerPlot:""},
    {label:"100 × 100 ft",quantity:"2",unitPrice:"69000.00",discountPerPlot:""},
  ],{mode:"cash"});
  const originalQuote=makeQuote("33600.00");
  const revisedQuote=makeQuote("33600.01");
  const state={status:"idle",error:"",pending:null,ids:0,writes:[],rows:new Map(),commitThenFail:false};
  const key=(snapshot,stamp="settings-v1")=>JSON.stringify([snapshot,stamp]);
  const snap=makeMixedSnapshot(originalQuote,client,"nova-royal");
  const currentDownloadKey={current:()=>key(snap)};
  let unlock, started;
  const startedPreparing=new Promise(resolve=>{started=resolve;});
  const wait=new Promise(resolve=>{unlock=resolve;});
  const context={
    canAttach:true,target:{id:leadId},estate:"nova-royal",downloading:false,
    saveGuard:{current:false},attachStatus:"idle",pendingAttach:null,scope,
    quote:originalQuote,boundClient:client,makeMixedSnapshot,
    reviewedBytesKey:key,
    getReviewedBytes:async (quote,person)=>new TextEncoder().encode("%PDF-1.7\n"+person.name+" "+String(quote.grandTotal)+"\n%%EOF").buffer,
    prepareMixedQuoteOriginal:async bytes=>{started();await wait;return prepareMixedQuoteOriginal(bytes);},
    attachScope:{current:scope},currentDownloadKey,currentAttachTarget:{current:leadId},
    crypto:{randomUUID:()=>{state.ids++;return "synthetic-"+state.ids;}},
    setAttachStatus:status=>{state.status=status;context.attachStatus=status;},
    setAttachError:error=>{state.error=error;},
    setPendingAttach:pending=>{state.pending=pending;context.pendingAttach=pending;},
    attachMixedQuoteProposal:async (id,leadId,snapshot,original)=>{
      const row={id,leadId,snapshot,original};
      state.writes.push(row);
      if(!state.rows.has(id))state.rows.set(id,row);
      if(state.commitThenFail){state.commitThenFail=false;throw new Error("response lost after commit");}
    }
  };
  const save=vm.runInNewContext(saveHandler+"\nsaveProposal",context);
  return {state,context,save,unlock,startedPreparing,makeQuote,originalQuote,revisedQuote,snap,key};
}
for(const change of ["price by one pesewa","template or signature","client name","target access","pending client lookup"]) {
  test("first proposal does not save after "+change+" changes during preparation",async()=>{
    const f=proposalFixture();
    const pending=f.save();
    await f.startedPreparing;
    if(change==="price by one pesewa")f.context.currentDownloadKey.current=()=>f.key(makeMixedSnapshot(f.revisedQuote,client,"nova-royal"));
    if(change==="template or signature")f.context.currentDownloadKey.current=()=>f.key(f.snap,"settings-v2");
    if(change==="client name")f.context.currentDownloadKey.current=()=>f.key(makeMixedSnapshot(f.originalQuote,{...client,name:"Another Synthetic Client"},"nova-royal"));
    if(change==="target access")f.context.currentAttachTarget.current=null;
    if(change==="pending client lookup")f.context.currentAttachTarget.current=null;
    f.unlock();await pending;
    assert.equal(f.state.ids,0);
    assert.equal(f.state.writes.length,0);
    assert.equal(f.state.status,"idle");
    assert.equal(f.state.pending,null);
    assert.equal(f.context.saveGuard.current,false);
    assert.match(f.state.error,/No proposal was saved/);
  });
}
test("reviewing changed amounts then saving creates exactly one original at the revised amount",async()=>{
  const f=proposalFixture();
  const first=f.save();await f.startedPreparing;
  const updated=makeMixedSnapshot(f.revisedQuote,client,"nova-royal");
  f.context.currentDownloadKey.current=()=>f.key(updated);
  f.unlock();await first;
  f.context.quote=f.revisedQuote;
  await f.save();
  assert.equal(f.state.ids,1);
  assert.equal(f.state.status,"saved");
  assert.equal(f.state.error,"");
  assert.equal(f.state.writes.length,1);
  const row=f.state.writes[0];
  assert.equal(row.snapshot.lines[0].price_minor,"3360001");
  const bytes=await verifyMixedQuoteOriginal(row.original.hex,row.original.sha256);
  assert.match(new TextDecoder().decode(bytes),/17160001/);
});
test("unchanged first proposal saves once with verified original PDF",async()=>{
  const f=proposalFixture();
  const save=f.save();await f.startedPreparing;
  await f.save(); // same-tab duplicate click while preparing
  f.unlock();await save;
  assert.equal(f.state.status,"saved");
  assert.equal(f.state.ids,1);
  assert.equal(f.state.writes.length,1);
  const row=f.state.writes[0];
  assert.equal(row.leadId,"synthetic-lead");
  assert.deepEqual(row.snapshot,f.snap);
  const bytes=await verifyMixedQuoteOriginal(row.original.hex,row.original.sha256);
  assert.match(new TextDecoder().decode(bytes),/17160000/);
});
test("lost first save response retains the exact ID, snapshot and PDF despite a subsequent price refresh",async()=>{
  const f=proposalFixture();
  f.state.commitThenFail=true;
  const first=f.save();await f.startedPreparing;f.unlock();await first;
  assert.equal(f.state.status,"failed");
  assert.equal(f.state.pending.id,"synthetic-1");
  const original=f.state.writes[0];
  f.context.quote=f.revisedQuote;
  f.context.currentDownloadKey.current=()=>f.key(makeMixedSnapshot(f.revisedQuote,client,"nova-royal"));
  f.context.currentAttachTarget.current=null;
  await f.save();
  assert.equal(f.state.writes.length,1);
  assert.equal(f.state.pending.id,"synthetic-1");
  assert.match(f.state.error,/No new save was attempted/);
  f.context.currentAttachTarget.current="synthetic-lead";
  await f.save();
  assert.equal(f.state.ids,1);
  assert.equal(f.state.writes.length,2);
  assert.equal(f.state.rows.size,1);
  assert.deepEqual(f.state.writes[1],original);
  assert.equal(f.state.status,"saved");
  assert.equal(f.state.pending,null);
});
test("scope changes retire a preparing proposal without writing",async()=>{
  const f=proposalFixture();const pending=f.save();await f.startedPreparing;
  f.context.attachScope.current=null;
  f.unlock();await pending;
  assert.equal(f.state.ids,0);
  assert.equal(f.state.writes.length,0);
});
test("preparation failure does not claim a write was attempted",async()=>{
  const f=proposalFixture();
  f.context.prepareMixedQuoteOriginal=async()=>{throw new Error("invalid original");};
  await f.save();
  assert.equal(f.state.status,"idle");
  assert.equal(f.state.ids,0);
  assert.equal(f.state.writes.length,0);
  assert.match(f.state.error,/No proposal was saved/);
});
test("screen checks the latest authorized target and clearly distinguishes stale review from ambiguous write",()=>{
  assert.match(screen,/currentAttachTarget.current=canAttach&&target&&target.id===leadId&&!leadQuery.isFetching\?target.id:null/);
  assert.match(screen,/attachStatus==='saving'\|\|attachStatus==='saved'\|\|\(!!pendingAttach/);
  assert.match(screen,/Retry uses the original prepared PDF and figures/);
  assert.match(screen,/\{attachError&&<p role="alert"/);
});
