const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');
const {createClient} = require('@supabase/supabase-js');

const source=readFileSync('src/app/(main)/dashboard/attendance/reports/attendance-reports-screen.tsx','utf8');
const js=s=>ts.transpile(s,{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022});
const helpers={};
runInNewContext(js(readFileSync('src/webnext/shared/lib/scopedEngagementRead.ts','utf8')),{exports:helpers});
const from='2026-12-01',to='2026-12-31';
const ids=(n,make)=>Array.from({length:n},(_,i)=>({id:String(i).padStart(5,'0'), ...make(i)}));

function fixture({ alter, staffKey='staff-a', n=1103 }={}) {
  const calls=[], leaveReads=[];
  const tables={
    attendance_log:ids(n,()=>({work_date:to,staff_key:staffKey})),
    attendance_exceptions:ids(503,()=>({exception_date:from,staff_key:staffKey})),
    attendance_policy:ids(251,()=>({effective_from:from})),
    profiles:ids(261,i=>({agent_key:`person-${i}`})),
  };
  const db=createClient('http://127.0.0.1:21569','fictional',{global:{fetch:async(input,init)=>{
    const u=new URL(input), t=u.pathname.split('/').at(-1);
    const offset=Number(u.searchParams.get('offset')??0);
    // Simulate an API row cap smaller than the requested page.
    const size=Math.min(90,Number(u.searchParams.get('limit')));
    calls.push({table:t,method:init.method,order:u.searchParams.get('order'),owner:u.searchParams.get('staff_key'),
      wantCount:new Headers(init.headers).get('prefer'),offset,signal:init.signal});
    let data=tables[t].slice(offset,offset+size),total=tables[t].length;
    const result=alter?.({t,offset,data,total});
    if(result) ({data,total}=result);
    return Response.json(data,{status:206,headers:{'Content-Range':`${offset}-${offset+data.length-1}/${total??'*'}`}});
  }},auth:{persistSession:false,autoRefreshToken:false}});
  const start=source.indexOf('async function verifiedPages');
  const end=source.indexOf('function localTime',start);
  const load=runInNewContext(js(source.slice(start,end)+'\nloadAttendance'),{
    requireSupabase:()=>db,readCompleteRows:helpers.readCompleteRows,
    loadAttendanceLeave:async (...args)=>{leaveReads.push(args);return [];},
  });
  return {calls,load,leaveReads};
}

test('large Attendance register reads all capped pages in deterministic order before returning counts',async()=>{
  const {calls,load,leaveReads}=fixture();
  const signal=new AbortController().signal;
  const read=await load('manager',true,from,to,'staff-a',signal);
  assert.deepEqual([read.rows.length,read.exceptions.length,read.policies.length,read.staff.length],[1103,503,251,261]);
  assert.equal(new Set(read.rows.map(row=>row.id)).size,1103);
  assert.equal(read.rows.at(-1).id,'01102');
  assert.deepEqual(leaveReads,[[from,to,'staff-a',signal]]);
  for (const c of calls) {
    assert.equal(c.method,'GET');
    assert.equal(c.wantCount,'count=exact');
    assert.match(c.order,/,id.asc$/);
    assert.strictEqual(c.signal,signal);
    if(c.table==='attendance_log'||c.table==='attendance_exceptions') assert.equal(c.owner,'eq.staff-a');
  }
  assert.deepEqual(calls.filter(c=>c.table==='attendance_log').slice(0,3).map(c=>c.offset),[0,90,180]);
});

test('staff report stays owner-scoped and does not read the Management directory',async()=>{
  const {calls,load,leaveReads}=fixture({n:12,staffKey:'staff-a'});
  await load('staff-a',false,from,to,'ignored-different-staff');
  assert.equal(leaveReads[0][2],'staff-a');
  assert.ok(!calls.some(c=>c.table==='profiles'));
  assert.ok(calls.filter(c=>['attendance_log','attendance_exceptions'].includes(c.table)).every(c=>c.owner==='eq.staff-a'));
});

test('register verification rejects duplicate, truncated, changing, uncounted, and out-of-scope pages',async()=>{
  const cases=[
    ({data,total})=>({data:[{...data[0],id:'00000'},...data.slice(1)],total}),
    ({total})=>({data:[],total}),
    ({data,total})=>({data,total:total+1}),
    ({data})=>({data,total:null}),
    ({data,total})=>({data:[{...data[0],staff_key:'other'},...data.slice(1)],total}),
    ({data,total})=>({data:[{...data[0],work_date:'2027-01-01',exception_date:'2027-01-01'},...data.slice(1)],total}),
  ];
  for (const t of ['attendance_log','attendance_exceptions']){
    for(const change of cases){
      const {load}=fixture({alter:p=>p.t===t&&p.offset===90?change(p):null});
      await assert.rejects(load('manager',true,from,to,'staff-a'),/verif|loaded completely/);
    }
  }
});

test('PDF handler never saves an offline report or an unverified refreshed report',async()=>{
  const start=source.indexOf('  async function download()');
  const end=source.indexOf('\n  return <main',start);
  const run=async (checked,result)=>{
    const errors=[];
    let requests=0,docs=0;
    const fn=runInNewContext(js(source.slice(start,end)+'\ndownload'),{
      reportChecked:checked, profile:{name:'Fictional'}, exportLock:{current:false},
      reportScope:'fixture', scopeRef:{current:'fixture'},
      report:{refetch:async()=>{requests++;return result;}},
      setPdfBusy:()=>{},setPdfError:value=>errors.push(value),
      jspdf_1:{jsPDF:class{constructor(){docs++;}}},Error,
    });
    await fn();
    return {requests,docs,errors};
  };
  assert.deepEqual(await run(false,{}),{requests:0,docs:0,errors:[]});
  for(const result of [{isError:true},{isPaused:true,data:{}},{data:null}]){
    const read=await run(true,result);
    assert.equal(read.requests,1);
    assert.equal(read.docs,0);
    assert.match(read.errors.at(-1),/Could not verify current attendance and leave/);
  }
});

test('PDF download uses verified current rows and never labels a filtered report All staff',async()=>{
  const start=source.indexOf('  async function download()');
  const end=source.indexOf('\n  return <main',start);
  const reportScope='fixture', payloads=[], names=[];
  const current={rows:[{id:'latest'}],policies:[],exceptions:[],staff:[],approvedLeave:[]};
  let saved=0;
  const fn=runInNewContext(js(source.slice(start,end)+'\ndownload'),{
    reportChecked:true,profile:{name:'Fictional'},manager:true,staffKey:'selected-staff',from,to,reportScope,scopeRef:{current:reportScope},
    report:{refetch:async()=>({data:current})},exportLock:{current:false},setPdfBusy:()=>{},setPdfError:()=>{},
    summarize:rows=>{assert.strictEqual(rows,current.rows); return {recorded:1,minutes:0};},
    registerEntries:rows=>rows.map(r=>({values:[r.id]})),buildSiteVisitAwareRegister:rows=>rows,hours:()=> '0 h',
    pdfBrandedHeader:(_doc,_title,_range,labels)=>{names.push(labels[0]);return 20;},
    pdfSectionTitle:(_doc,y)=>y,pdfReportFooter:()=>{},
    autoTable:(_doc,params)=>payloads.push(params),
    jsPDF:class {internal={pageSize:{getWidth:()=>210}};setFontSize(){} text(){} save(){saved++;}},
  });
  await fn();
  assert.deepEqual(names,['Selected staff']);
  assert.equal(saved,1);
  assert.equal(payloads[1].body[0][0],'latest');
});
