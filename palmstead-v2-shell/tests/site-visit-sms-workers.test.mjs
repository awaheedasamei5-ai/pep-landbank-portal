import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { smsLaunchCutoff } from "../supabase/functions/_shared/siteVisitSmsLaunch.ts";
import test from "node:test";

// Exercise the actual Edge entrypoints without a Supabase client, runtime
// secrets, a network socket, a real recipient or provider. Any unexpected
// service method fails the test.
const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "npm:@supabase/supabase-js@2.116.0") {
      return { shortCircuit: true, url: "data:text/javascript,export function createClient(){return globalThis.__palmsteadFixtureClient}" };
    }
    return nextResolve(specifier, context);
  },
});
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const staffId = id(3), reviewerId = id(4);
const cases = [
  {
    name: "roster", worker: "process-site-visit-duty-roster", queue: "site_visit_auto_duty_notice_queue",
    flags: { SITE_VISIT_AUTO_ROSTER_ENABLED:"true", SITE_VISIT_AUTO_DUTY_SMS_ENABLED:"true" },
    claim: "site_visit_claim_duty_notices_since",
    notice: { duty_id:id(1), recipient_id:staffId, notice_kind:"assigned", duty_date:"2099-12-09", slot_time:"08:00" },
    expected: /on Site Visit duty 2099-12-09 at 08:00/,
  },
  {
    name: "leave", worker: "process-site-visit-comp-leave-notices", queue: "site_visit_comp_leave_notice_queue",
    flags: { SITE_VISIT_COMP_LEAVE_SMS_ENABLED:"true" },
    claim: "site_visit_comp_claim_leave_notices_since",
    notice: { id:id(2), request_id:id(1), recipient_id:staffId, notice_kind:"approved" },
    expected: /Congratulations! Your Site Visit leave is approved for 9 Dec 2099/,
  },
];
const upcoming = "2099-12-09";
const expired = "2000-12-09";
const cutoff = "2026-01-01T00:00:00Z";
let runCount = 0;
test("launch cutoff requires a valid, explicit UTC timestamp that is not in the future", () => {
  const now = new Date("2026-01-01T00:00:00Z");
  assert.equal(smsLaunchCutoff(cutoff, now), cutoff);
  for (const raw of [undefined, "", "2026-02-30T00:00:00Z", "2026-01-01T00:00:01Z", "2026-01-01T00:00:00+00:00"]) {
    assert.equal(smsLaunchCutoff(raw, now), null);
  }
});
const data = x => ({ data:x, error:null });

async function run(fixture, overrides={}) {
  const previousFetch = globalThis.fetch;
  const previousDeno = globalThis.Deno;
  const trace = { rpc:[], sends:[], saves:[] };
  const requests = {
    site_visit_comp_leave_requests: data({manager_id:staffId,status:overrides.stale?"pending":"approved",leave_date:overrides.expired?expired:upcoming,report_evidence_required:true}),
    site_visit_comp_leave_events: data({event_id:"9007199254740998",actor_id:reviewerId,event_type:"approved"}),
    site_visit_manager_duties: data({manager_id:staffId,status:overrides.stale?"cancelled":"scheduled"}),
  };
  const people = [{id:staffId,active:!overrides.inactive,role:"agent",phone:"0550000000"},
    {id:reviewerId,active:true,role:"manager",phone:null}];
  globalThis.__palmsteadFixtureClient = {
    async rpc(name,args) {
      trace.rpc.push([name,args]);
      if(name==="verify_leave_sms_worker_token") return data(args.p_token === "fixture-worker");
      if(name==="site_visit_apply_roster_changes") return data(1);
      if(name===fixture.claim) {
        assert.deepEqual(args,{p_not_before:cutoff,p_limit:4});
        return data([{...fixture.notice,...(overrides.expired?{duty_date:expired}:{})}]);
      }
      throw new Error("Unexpected RPC");
    },
    from(table) {
      const filters=[];
      const builder = {
        select() { return builder; },
        eq(k,v) { filters.push([k,v]); return builder; },
        async in() { assert.equal(table,"profiles"); return data(people); },
        async single() { if(table==="profiles")return data(people[0]); assert.ok(requests[table]); return requests[table]; },
        update(value) { assert.equal(table,fixture.queue); trace.saves.push({value,filters}); return builder; },
        then(resolve,reject) { return Promise.resolve(data(null)).then(resolve,reject); },
      };
      return builder;
    },
  };
  const env = {SUPABASE_URL:"https://fixture.invalid",SUPABASE_SERVICE_ROLE_KEY:"fixture-service",ARKESEL_API_KEY:"fixture-provider",
    SITE_VISIT_SMS_NOT_BEFORE:overrides.missingCutoff?undefined:cutoff,
    ...(overrides.disabled ? {} : fixture.flags)};
  let handle;
  globalThis.Deno = { env:{ get:key=>env[key] }, serve:fn=>{ handle=fn; } };
  globalThis.fetch = async (url, options) => {
    assert.equal(url,"https://sms.arkesel.com/api/v2/sms/send");
    const body=JSON.parse(options.body);
    trace.sends.push(body);
    assert.deepEqual(body.recipients,["233550000000"]);
    assert.match(body.message,fixture.expected);
    assert.ok(body.message.length<=160);
    if(overrides.rateLimited) return Response.json({status:"error"},{status:429});
    if(overrides.uncertain) throw new Error("fixture timeout");
    return Response.json({status:"success",data:[{recipient:"233550000000",id:"fake-provider-reference"}]});
  };
  try {
    await import(`../supabase/functions/${fixture.worker}/index.ts?fixture=${runCount++}`);
    const response=await handle(new Request("https://fixture.invalid",{method:"POST",headers:{"x-internal-secret":overrides.intruder?"wrong":"fixture-worker"}}));
    return {...trace,status:response.status,body:await response.json()};
  } finally {
    delete globalThis.__palmsteadFixtureClient;
    globalThis.Deno=previousDeno;
    globalThis.fetch=previousFetch;
  }
}

test.after(() => hook.deregister());
for (const fixture of cases) {
  test(`${fixture.name} worker stays off without an explicit setting and rejects unauthorized requests`, async () => {
    const off=await run(fixture,{disabled:true});
    assert.equal(off.status,200);
    assert.equal(off.body.smsEnabled,false);
    assert.equal(off.rpc.length,1);
    assert.equal(off.sends.length,0);
    const blockedLaunch=await run(fixture,{missingCutoff:true});
    assert.equal(blockedLaunch.sends.length,0);
    assert.ok(!blockedLaunch.rpc.some(([name])=>name===fixture.claim));
    const unauthorized=await run(fixture,{intruder:true});
    assert.equal(unauthorized.status,401);
    assert.equal(unauthorized.sends.length,0);
  });

  test(`${fixture.name} worker accepts a fake delivery only after the exact active recipient and status are checked`,async()=>{
    const accepted=await run(fixture);
    assert.equal(accepted.body.providerAccepted,1);
    assert.equal(accepted.sends.length,1);
    assert.deepEqual(accepted.saves[0].value,{status:"accepted",provider_reference:"fake-provider-reference"});
    assert.ok(accepted.saves[0].filters.some(([name,value])=>name==="status"&&value==="sending"));
    for (const override of [{stale:true},{inactive:true},{expired:true}]) {
      const blocked=await run(fixture,override);
      assert.equal(blocked.sends.length,0);
      assert.equal(blocked.saves[0].value.status,"cancelled");
    }
  });

  test(`${fixture.name} worker preserves uncertainty rather than making a second SMS attempt`, async () => {
    for (const override of [{uncertain:true},{rateLimited:true}]) {
      const result=await run(fixture,override);
      assert.equal(result.sends.length,1);
      assert.equal(result.body.providerAccepted,0);
      assert.deepEqual(result.saves[0].value,{status:"uncertain",provider_reference:null});
    }
  });
}
