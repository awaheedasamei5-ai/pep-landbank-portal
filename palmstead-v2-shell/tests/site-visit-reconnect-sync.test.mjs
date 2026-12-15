import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {QueryClient,QueryObserver} from '@tanstack/react-query';

const symbol=Symbol.for('palmstead.site-visit-reconnect-fixture');
const ctx='globalThis[Symbol.for("palmstead.site-visit-reconnect-fixture")]';
const source=(code)=>({url:'data:text/javascript,'+encodeURIComponent(code),shortCircuit:true});
registerHooks({resolve(specifier,context,next){
  if(context.parentURL?.endsWith('/useDashboardRealtime.ts')){
    if(specifier==='react')return source(`export const useEffect=(fn)=>{${ctx}.cleanup=fn()};`);
    if(specifier==='@tanstack/react-query')return source(`export const useQueryClient=()=>${ctx}.cache;`);
    if(specifier==='../../../data/client')return source(`export const getSupabaseClient=()=>${ctx}.client;`);
    if(specifier==='../../../auth/useSessionStore')return source(`export const useSessionStore=(select)=>select(${ctx}.session);`);
  }
  try{return next(specifier,context)}catch(err){
    if(err.code==='ERR_MODULE_NOT_FOUND'&&specifier.startsWith('.')&&context.parentURL?.endsWith('.ts'))
      return next(specifier+'.ts',context);
    throw err;
  }
}});
const {useDashboardRealtime}=await import('../src/webnext/features/dashboard/hooks/useDashboardRealtime.ts');
const {isUpcomingRegisterVisit}=await import('../src/webnext/features/site-visits/lib/upcomingVisitWindow.ts');
const today='2026-12-14';
const keys={
 home:['weekSiteVisits','home-upcoming-count','staff-a',false,today,'2026-12-20',false],
 preview:['weekSiteVisits','home-upcoming-rows','staff-a',false,today,'2026-12-20',false],
 week:['siteVisitsAll','register','staff-a','agent',false,false,today,'2026-12-20','staff-a'],
 history:['siteVisitsAll','register','staff-a','agent',false,false],
 own:['siteVisits','staff-a'],
 linked:['siteVisitsForLead','fictional-lead','staff-a','agent',false],
 other:['weekSiteVisits','home-upcoming-count','staff-b',false,today,'2026-12-20',false],
 unrelated:['profiles']
};
function setup(t){
 const cache=new QueryClient({defaultOptions:{queries:{staleTime:Infinity,retry:false}}});
 const subscriptions=[], reads=[], disposers=[];
 const profile={key:'staff-a',role:'agent'};
 let onStatus;
 let row={id:'fixture-visit',agentKey:profile.key,visitDate:today,attended:null,status:'Pending',deletedAt:null};
 const managed=new Set(['home','preview','week','history','own','linked']);
 function view(scope){
   if(scope==='other')return 'other cache';
   if(scope==='unrelated')return 'unrelated cache';
   const upcoming=isUpcomingRegisterVisit(row,today,{until:'2026-12-20',staffKey:profile.key});
   if(scope==='home')return Number(upcoming);
   if(scope==='preview'||scope==='week')return upcoming?[row.id]:[];
   return row.deletedAt?[]:[row];
 }
 for(const [scope,key] of Object.entries(keys)){
   cache.setQueryData(key,view(scope));
   if(scope==='other')continue;
   const o=new QueryObserver(cache,{queryKey:key,queryFn:async()=>{reads.push(scope);return view(scope);}});
   disposers.push(o.subscribe(()=>{}));
 }
 const channel={
  on(event,filter,fn){assert.equal(event,'postgres_changes');subscriptions.push({filter,fn});return this},
  subscribe(fn){onStatus=fn;return this}
 };
 globalThis[symbol]={cache,session:{profile,demoMode:false},client:{channel:()=>channel,removeChannel:c=>assert.equal(c,channel)}};
 t.after(()=>{globalThis[symbol]?.cleanup?.();disposers.forEach(fn=>fn());cache.clear();delete globalThis[symbol]});
 useDashboardRealtime();
 const visit=subscriptions.filter(s=>s.filter.table==='site_visits');
 assert.equal(visit.length,1);
 return {cache,reads,managed,connect:state=>onStatus(state),change:values=>{row={...row,...values}},emit:()=>visit[0].fn({eventType:'UPDATE'})};
}
async function check(e,value){
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(new Set(e.reads),e.managed);
 assert.equal(e.cache.getQueryData(keys.home),value);
 for(const k of ['week','preview'])assert.deepEqual(e.cache.getQueryData(keys[k]),value?['fixture-visit']:[]);
 assert.equal(e.cache.getQueryData(keys.other),'other cache');
 assert.equal(e.cache.getQueryData(keys.unrelated),'unrelated cache');
}
for(const [label,change] of [['attendance',{attended:true}],['no-show',{attended:false}],['reschedule',{visitDate:'2026-12-21'}],['cancellation',{deletedAt:today}]])
 test(label+' refreshes Home and the seven-day register together',async t=>{
  const e=setup(t);e.connect('SUBSCRIBED');assert.deepEqual(e.reads,[]);
  e.change(change);e.emit();await check(e,0);
 });
test('reconnect catches an update missed while HTTP stayed available',async t=>{
 const e=setup(t);e.connect('SUBSCRIBED');assert.deepEqual(e.reads,[]);
 e.connect('CHANNEL_ERROR');e.change({visitDate:'2026-12-21'});
 assert.equal(e.cache.getQueryData(keys.home),1);
 e.connect('SUBSCRIBED');await check(e,0);
});

test('linked Pipeline visit clears after reconnect when the booking was cancelled',async t=>{
 const e=setup(t);e.connect('SUBSCRIBED');
 assert.equal(e.cache.getQueryData(keys.linked).length,1);
 e.connect('CHANNEL_ERROR');e.change({deletedAt:today});
 assert.equal(e.cache.getQueryData(keys.linked).length,1);
 e.connect('SUBSCRIBED');await check(e,0);
 assert.deepEqual(e.cache.getQueryData(keys.linked),[]);
});
