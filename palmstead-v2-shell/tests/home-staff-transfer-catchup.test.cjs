const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const root='src/app/(main)/dashboard/default/_components/vision/';
function load(file,deps){
  const exports={};
  const script=ts.transpile(readFileSync(root+file,'utf8'),{
    jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,
  });
  runInNewContext(script,{exports,require:id=>deps[id]??{},Date,Intl});
  return exports;
}
const previousHomeDateScope=()=>({from:'2026-11-01',to:'2026-11-18'});
const readers=load('first-row-data.ts',{'./reference-period':{previousHomeDateScope,homeGhanaDay:()=> '2026-12-18'}});
const payments=load('vision-payment-read-model.ts',{'./vision-payment-pages':{readVisionPaymentRows:()=>{throw Error('Cash reads must not run on lead count refresh');}}});
const date='2026-12-18';
const staff={active:true,role:'agent',staffKey:'agent-a'};
const manager={active:true,role:'manager',staffKey:'manager-a'};
const signal=new AbortController().signal;
function fixture(){
  const queries=[], reads=[];
  const rows=[
    {id:'move',agent_key:'agent-a',created_at:'2026-12-01T00:00:00.000Z',deleted_at:null},
    {id:'prior',agent_key:'agent-a',created_at:'2026-11-15T00:00:00.000Z',deleted_at:null},
    {id:'outside',agent_key:'agent-b',created_at:'2026-12-02T00:00:00.000Z',deleted_at:null},
    {id:'archived',agent_key:'agent-a',created_at:'2026-12-03T00:00:00.000Z',deleted_at:'2026-12-04'},
  ];
  const db={from(table){
    const request={table, filters:[]}; reads.push(request);
    const query={select(cols,opts){request.cols=cols;request.head=opts.head;request.count=opts.count;return query;},
      abortSignal(input){
        request.signal=input;
        return Promise.resolve({count:rows.filter(row=>request.filters.every(([op,k,v])=>op==='gte'?row[k]>=v:op==='lt'?row[k]<v:row[k]===v)).length,error:null});
      }};
    for (const op of ['eq','is','gte','lt']) query[op]=(...args)=>{request.filters.push([op,...args]);return query;};
    return query;
  }};
  const {useVisionMetrics}=load('vision-home-first-panels.tsx',{
    'react/jsx-runtime':{jsx:(type,props)=>({type,...props})},
    '@tanstack/react-query':{useQuery:opts=>{queries.push(opts);return {isPending:true};}},
    '@/lib/palmstead/use-manager-overview':{useOverviewLeads:()=>({})},
    '@/lib/supabase.client':{requireSupabase:()=>db},
    '@/lib/palmstead/home-drilldown':{homeMetricHref:()=>'/fixture'},
    './first-row-data':readers,'./vision-payment-read-model':payments,'./reference-period':{previousHomeDateScope},
    './vision-kpi-comparison':{formatVisionKpiComparison:()=>null,visionComparisonPeriodLabel:()=> 'prior'},
    './vision-fully-paid':{FullyPaidVerificationError:Error},
  });
  function options(viewer,reporting=null){
    queries.length=0; useVisionMetrics(viewer,reporting,date);
    return {counts:queries.filter(q=>q.queryKey[0]==='vision-home-leads-count'),other:queries.filter(q=>q.queryKey[0]!=='vision-home-leads-count')};
  }
  return {rows, reads, options};
}

test('staff can catch a lost transfer on the next foreground count check without cash reads',async()=>{
  const f=fixture();
  const {counts,other}=f.options(staff);
  assert.equal(counts.length,3);
  assert.ok(counts.every(q=>q.enabled&&q.refetchInterval===60_000&&q.refetchIntervalInBackground===false&&q.refetchOnWindowFocus==='always'));
  assert.ok(other.every(q=>q.refetchInterval===undefined));
  const refresh=()=>Promise.all(counts.map(q=>q.queryFn({signal})));
  assert.deepEqual(await refresh(),[1,1,2]);
  f.rows[0].agent_key='agent-b'; // No event reaches previous owner's session.
  assert.deepEqual(await refresh(),[0,1,1]);
  assert.ok(f.reads.every(r=>r.table==='leads'&&r.head===true&&r.count==='exact'&&r.filters.some(([op,key,val])=>op==='eq'&&key==='agent_key'&&val==='agent-a')&&r.signal===signal));
  assert.deepEqual(Array.from(f.reads[0].filters.find(([op])=>op==='lt')),['lt','created_at','2026-12-19T00:00:00.000Z']);
});

test('management and cash are not polled, and hidden totals are not enabled on Staff Home',()=>{
  const f=fixture();
  const mgmt=f.options(manager);
  assert.ok(mgmt.counts.every(q=>q.refetchInterval===undefined));
  assert.equal(mgmt.counts[2].enabled,false);
  const selected=f.options(staff,{from:'2026-12-01',to:'2026-12-05'});
  assert.equal(selected.counts[2].enabled,false);
  assert.deepEqual(Array.from(selected.counts[0].queryKey).slice(-2),['2026-12-01','2026-12-05']);
  assert.ok(f.options({...staff,active:false}).counts.every(q=>!q.enabled));
});
