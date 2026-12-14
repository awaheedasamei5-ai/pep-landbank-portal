import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
const slot = Symbol.for("palmstead.overview.fixtures");
const dataUrl = code => ({url: "data:text/javascript," + encodeURIComponent(code), shortCircuit: true});
const hooks = registerHooks({resolve(name, context, next) {
  if (context.parentURL?.endsWith("/use-finance-overview.ts")) {
    if (name === "./finance-overview-approvals") return next(`${name}.ts`, context);
    if (name === "./finance-overview-spending") return next(`${name}.ts`, context);
    if (name === "@tanstack/react-query") return dataUrl("export const useQuery = options => options;");
    if (name === "@/lib/supabase.client") return dataUrl("export const requireSupabase = () => globalThis[Symbol.for('palmstead.overview.fixtures')];");
    if (name === "@/lib/palmstead/format") {
      return dataUrl('export const today=()=>"2026-12-06"; export const monthKey=s=>s.slice(0,7); export const shiftMonth=(s,n)=>new Date(Date.UTC(+s.slice(0,4),+s.slice(5,7)-1+n,1)).toISOString().slice(0,7);');
    }
  }
  return next(name, context);
}});
const {useFinanceOverview} = await import("../src/app/(main)/dashboard/finance/_components/use-finance-overview.ts");
const fixture = {
  leads: {grand_total: 900, amt_paid: 100},
  payments: {amount: 100, status: "approved", payment_date: "2026-12-02"},
  expenses: {amount: 20, status: "approved", expense_date: "2026-12-02", category: "Fixture"},
};
const cases = [
  ["manager complete", undefined, undefined],
  ["staff complete", undefined, "fixture-staff"],
  ["verified empty", {count:0,data:[]}, undefined],
  ["payment rows capped", {count:1001,data:Array(1000).fill(fixture.payments)}, undefined],
  ["missing exact count", {count:null}, undefined],
  ["failed read", {error: Error("Unavailable")}, "fixture-staff"],
  ["malformed page", {count:0,data:null}, undefined],
];
for (const [title, variation, owner] of cases) test(title, async t => {
  const controller = new AbortController();
  const scoped = [];
  globalThis[slot] = {from(table) {
    return {
      head: false,
      select(_columns, options) {this.head=Boolean(options.head);assert.equal(options.count,"exact");return this;},
      gte(_key, value) {assert.equal(value,"2026-07-01");return this;},
      is(key, value) {assert.equal(key,"deleted_at");assert.equal(value,null);return this;},
      eq(key, value) {if (key!=="status") scoped.push([table,key,value]);return this;},
      async abortSignal(signal) {
        assert.equal(signal,controller.signal);
        if (this.head) return {count:0,data:null,error:null};
        if (table==="finance_request_receipt_submissions" || table==="finance_request_retirements") {
          return {count:0,data:[],error:null};
        }
        return {count:1,data:[fixture[table]],error:null,...((table==="payments" || title==="verified empty") ? variation : null)};
      },
    };
  }};
  t.after(()=>delete globalThis[slot]);
  const read = useFinanceOverview(!owner,owner).queryFn({signal:controller.signal});
  if (variation && title!=="verified empty") await assert.rejects(read,/could not verify/);
  else {
    const actual = await read;
    const scale = title==="verified empty" ? 0 : 1;
    assert.equal(actual.collectedThisMonth,100*scale);
    assert.equal(actual.outstanding,800*scale);
    assert.equal(actual.expenseBurnThisMonth,20*scale);
    assert.equal(actual.monthlyTrend[5].collected,100*scale);
  }
  assert.deepEqual(scoped,owner ? [["payments","agent_key",owner],["leads","agent_key",owner],["expenses","logged_by",owner],["payments","agent_key",owner],["expenses","logged_by",owner]] : []);
  await read.catch(()=>{});
});
test.after(()=>hooks.deregister());
