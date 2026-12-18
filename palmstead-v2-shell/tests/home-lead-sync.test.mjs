import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {QueryClient,QueryObserver} from '@tanstack/react-query';

const symbol=Symbol.for('palmstead.home-lead-sync-fixture');
const ctx='globalThis[Symbol.for("palmstead.home-lead-sync-fixture")]';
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

const month = ['2026-12-01','2026-12-31'];
const prior = ['2026-11-01','2026-11-30'];
function setup(profile, rows) {
  const cache = new QueryClient({defaultOptions:{queries:{staleTime:Infinity,retry:false}}});
  const observers = [], subscriptions = [], reads = [];
  let status;
  const channel = {
    on(_type, filter, cb) { subscriptions.push({filter,cb}); return this; },
    subscribe(cb) { status=cb; return this; },
  };
  const manager = profile.role === 'manager';
  const scoped = rows => rows.filter(row => !row.archived && (manager || row.owner===profile.key));
  const keys = {
    total: ['homeOverview',profile.key,manager,'leads'],
    current: ['vision-home-leads-count',profile.role,profile.key,...month],
    prior: ['vision-home-leads-count',profile.role,profile.key,...prior],
    cash: ['vision-home-sales',profile.role,profile.key,...month],
    visits: ['homeOverview',profile.key,manager,'visits'],
  };
  const value = label => label==='total' ? scoped(rows).length :
    label==='current'||label==='prior' ? scoped(rows).filter(row=>row.date.startsWith((label==='current'?month:prior)[0].slice(0,7))).length : 'fixture';
  for (const [label, key] of Object.entries(keys)) {
    cache.setQueryData(key,value(label));
    const observer=new QueryObserver(cache,{queryKey:key,queryFn:async()=>{reads.push(label);return value(label);}});
    observers.push(observer.subscribe(()=>{}));
  }
  globalThis[symbol]={cache,session:{profile,demoMode:false},client:{channel:()=>channel,removeChannel:()=>{}}};
  useDashboardRealtime();
  const cleanup=globalThis[symbol].cleanup;
  const lead=subscriptions.find(({filter})=>filter.table==='leads');
  status('SUBSCRIBED');
  return {reads, filter:lead.filter.filter,
    emit(after) { if (!lead.filter.filter || lead.filter.filter===`agent_key=eq.${after.owner}`) lead.cb({new:after}); },
    reconnect() { status('CHANNEL_ERROR'); status('SUBSCRIBED'); },
    counts:()=>['total','current','prior'].map(label=>cache.getQueryData(keys[label])),
    close:()=>{cleanup();observers.forEach(fn=>fn());cache.clear();},
  };
}
const settle = () => new Promise(resolve=>setImmediate(resolve));

test('Management Home catches create, archive and restore in the correct period without refetching cash',async t=>{
  const old={owner:'staff-a',date:'2026-11-30',archived:false};
  const rows=[old];
  const e=setup({key:'mgr',role:'manager'},rows);
  t.after(e.close);
  assert.equal(e.filter,undefined);
  assert.deepEqual(e.counts(),[1,0,1]);
  const created={owner:'staff-b',date:'2026-12-01',archived:false};
  rows.push(created); e.emit(created); await settle();
  assert.deepEqual(e.counts(),[2,1,1]);
  old.archived=true; e.emit(old); await settle();
  assert.deepEqual(e.counts(),[1,1,0]);
  old.archived=false; e.emit(old); await settle();
  assert.deepEqual(e.counts(),[2,1,1]);
  assert.deepEqual(new Set(e.reads),new Set(['total','current','prior']));
});

test('staff filters are unchanged: transfer arrival refreshes destination, reconnect catches a missed departure',async t=>{
  const row={owner:'staff-a',date:'2026-12-01'};
  const from=setup({key:'staff-a',role:'agent'},[row]);
  const to=setup({key:'staff-b',role:'agent'},[row]);
  t.after(()=>{from.close();to.close();delete globalThis[symbol]});
  assert.equal(from.filter,'agent_key=eq.staff-a');
  assert.equal(to.filter,'agent_key=eq.staff-b');
  row.owner='staff-b';
  from.emit(row); to.emit(row); await settle();
  assert.deepEqual(to.counts(),[1,1,0]);
  assert.deepEqual(from.counts(),[1,1,0]); // fixture only delivers a matching after-image
  assert.equal(to.reads.includes('cash'),false);
  from.reconnect(); await settle();
  assert.deepEqual(from.counts(),[0,0,0]);
});
