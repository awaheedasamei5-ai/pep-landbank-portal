const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');
const { runInNewContext } = require('node:vm');
const { createClient } = require('@supabase/supabase-js');
const root = 'src/webnext/features/attendance/';

function load(file,deps={},DateClass=Date) {
  const exports={};
  const js=ts.transpile(readFileSync(root+file,'utf8'),{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022});
  runInNewContext(js,{exports,Date:DateClass,require:id=>deps[id]});
  return exports;
}
const helper=load('lib/forgottenCheckout.ts');
const open={id:'fictional-punch',staffKey:'fictional-staff',workDate:'2026-12-17',signInAt:'2026-12-17T08:00:00Z',signOutAt:null};
const plan=(row=open,time='17:00:00')=>helper.forgottenCheckoutCandidate(row,'fictional-staff','2026-12-18',time);

test('forgotten checkouts use Ghana shift end regardless of device zone',()=>{
  assert.equal(plan().signOutAt,'2026-12-17T17:00:00.000Z');
  for(const row of [
    {...open,workDate:'2026-12-18'},
    {...open,workDate:'2026-12-19'},
    {...open,staffKey:'someone-else'},
    {...open,signOutAt:'2026-12-17T18:00:00Z'},
    {...open,signInAt:'2026-12-17T17:00:00Z'},
    {...open,signInAt:'2026-12-17T20:00:00Z'},
    {...open,signInAt:'invalid'},
    {...open,workDate:'2026-11-31'},
  ]) assert.equal(plan(row),null);
  assert.equal(plan(open,'25:00'),null);
});

function fixture(response) {
  const calls=[];
  const db=createClient('http://127.0.0.1:21569','fictional',{global:{fetch:async(url,init)=>{
    const u=new URL(url);
    assert.equal(u.pathname,'/rest/v1/attendance_log');
    assert.equal(init.method,'PATCH');
    calls.push({query:Object.fromEntries(u.searchParams),patch:JSON.parse(init.body)});
    return Response.json(response);
  }},auth:{persistSession:false,autoRefreshToken:false}});
  return {db,calls};
}
test('automatic checkout updates only the unchanged open shift and verifies the response',async()=>{
  const {db,calls}=fixture([{id:open.id,sign_out_at:'2026-12-17T17:00:00+00:00'}]);
  assert.equal(await helper.saveForgottenCheckout(db,plan()),true);
  assert.deepEqual(calls,[{query:{id:'eq.fictional-punch',staff_key:'eq.fictional-staff',work_date:'eq.2026-12-17',
    sign_in_at:'eq.2026-12-17T08:00:00Z',sign_out_at:'is.null',select:'id,sign_out_at'},
    patch:{sign_out_at:'2026-12-17T17:00:00.000Z'}}]);
  assert.equal(await helper.saveForgottenCheckout(fixture([]).db,plan()),false);
  assert.equal(await helper.saveForgottenCheckout(fixture([{id:open.id,sign_out_at:'2026-12-17T18:00:00Z'}]).db,plan()),false);
});

test('Attendance reports only confirmed automatic closeouts',async()=>{
  const other={...open,id:'already-closed',workDate:'2026-12-16',signInAt:'2026-12-16T08:05:00Z'};
  const attempted=[],messages=[],invalidations=[],effects=[];
  class FixtureDate extends Date { constructor(...args){super(...(args.length?args:['2026-12-18T09:00:00Z']));} }
  const {useAttendance}=load('hooks/useAttendance.ts',{
    react:{useState:initial=>[initial,v=>messages.push(v)],useEffect:fn=>effects.push(fn),useCallback:fn=>fn},
    '@tanstack/react-query':{useQueryClient:()=>({invalidateQueries:k=>invalidations.push(k)}),useQuery:opts=>({
      data:opts.queryKey[0]==='attendanceHistory'?[open,other]:{workEndTime:'17:00'},
    })},
    '../../../data/client':{getSupabaseClient:()=>({})},
    '../../../auth/useSessionStore':{useSessionStore:f=>f({profile:{key:'fictional-staff'},demoMode:false})},
    '../lib/forgottenCheckout':{...helper,saveForgottenCheckout:async(_db,target)=>{
      attempted.push(target.id);return target.id===open.id;
    }},
  }, FixtureDate);
  useAttendance();
  effects[1]();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(attempted,[open.id,other.id]);
  assert.equal(messages.length,1);
  assert.match(messages[0],/2026-12-17/);
  assert.doesNotMatch(messages[0],/2026-12-16/);
  assert.equal(invalidations.length,2);
});
