import test from "node:test";
import assert from "node:assert/strict";
import { readContractLedgerForReview } from "../src/webnext/features/contracts/lib/readContractLedgerForReview.ts";
import { resolveContractPayment } from "../src/webnext/features/contracts/lib/contractPaymentBasis.ts";

function fixture({ paymentSets = [[]], paid = 0, owner = "staff", viewer = "staff", permission = false, overrides = {} } = {}) {
  const reads = [];
  const times = { paymentPass: -1, scope: 0 };
  const db = {
    async rpc(fn, args) {
      reads.push(["rpc", fn, args]);
      return { data: fn === "my_key" ? viewer : permission, error: null };
    },
    from(table) {
      const query = { values: { table } };
      const builder = {
        select(columns, opts) { query.values.columns = columns; query.values.selectOpts = opts; return this; },
        eq(name, value) { query.values[name] = value; return this; },
        is(name, value) { query.values[name] = value; return this; },
        order(name, opts) { query.values.order = [name,opts]; return this; },
        async maybeSingle() {
          reads.push(query.values);
          times.scope++;
          return { data: { id:"alpha", agent_key:owner, amt_paid:paid, ...overrides.scope?.(times.scope) }, error:null };
        },
        async range(start, end) {
          query.values.range = [start,end];
          reads.push(query.values);
          if (!start) times.paymentPass++;
          const set = paymentSets[Math.min(paymentSets.length - 1,times.paymentPass)];
          return { data:set.slice(start,end + 1), count:set.length, error:null, ...overrides.payment?.(start,times.paymentPass) };
        },
      };
      return builder;
    },
  };
  return { db, reads };
}
const payment = (id, amount = 40) => ({ id, amount, status:"approved", lead_id:"alpha", voided_at:null });

test("reads every approved page twice with exact counts, scoped to this lead", async () => {
  const rows = Array.from({ length: 251 },(_,i)=>payment("id"+String(i).padStart(3,"0")));
  const { db,reads } = fixture({ paymentSets:[rows], paid:10040 });
  const snap = await readContractLedgerForReview(db,"alpha");
  assert.equal(snap.rows.length,251);
  assert.equal(snap.completeness,"verified");
  assert.equal(resolveContractPayment({ agreedTotal:20000,leadId:"alpha",basis:{kind:"ledger",snapshot:snap} }).paidPesewas,1004000);
  assert.deepEqual(reads.filter((r)=>r.table==="payments").map((r)=>r.range),[[0,249],[250,499],[0,249],[250,499]]);
  assert.ok(reads.filter((r)=>r.table==="payments").every((r)=>r.status==="approved" && r.lead_id==="alpha" && r.selectOpts.count==="exact"));
});

test("cannot mistake another owner's hidden empty results for zero", async () => {
  const noAccess = fixture({ owner:"other" });
  await assert.rejects(readContractLedgerForReview(noAccess.db,"alpha"),/could not be verified/);
  assert.ok(!noAccess.reads.some((r)=>r.table==="payments"));
  const manager = fixture({ owner:"other",permission:true });
  assert.equal((await readContractLedgerForReview(manager.db,"alpha")).rows.length,0);
  assert.ok(manager.reads.some((r)=>r[0]==="rpc" && r[2]?.p_key==="payments.view_all"));
});

test("fails closed on caps, count drift, different approval and changed active owner", async () => {
  for (const f of [
    fixture({ paymentSets:[[payment("a")]],overrides:{payment:()=>({data:[],count:1})} }),
    fixture({ paymentSets:[[payment("a")]],overrides:{payment:()=>({count:null})} }),
    fixture({ paymentSets:[[payment("a")],[payment("replacement")]],paid:40 }),
    fixture({ paymentSets:[[payment("a"),payment("a")]],paid:80 }),
    fixture({ paymentSets:[[payment("a")]],paid:40,permission:true,overrides:{scope:(pass)=>pass===2?{agent_key:"different"}:{}} }),
  ]) await assert.rejects(readContractLedgerForReview(f.db,"alpha"),/could not be verified/);
});
