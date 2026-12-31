import test from 'node:test';
import assert from 'node:assert/strict';
import { readUrgentSchedule, urgentTaskScope, urgentTaskState, URGENT_TASK_COLUMNS } from '../src/app/(main)/dashboard/operations/_components/read-urgent-schedule.ts';
import { getScheduleUrgency } from '../src/app/(main)/dashboard/operations/_components/schedule-urgency.ts';
const old='2026-12-01', today='2027-01-01', assignee='fictional';
const mk=(i,date=old)=>({id:String(i).padStart(6,'0'),assigned_to:assignee,title:'Fixture '+i,item_date:date,start_time:'10:00:00',end_time:'11:00:00',status:'open'});
const rows=[...Array.from({length:1000},(_,i)=>mk(i+1)),mk(1001,today)];
const scope={assignee,from:'2026-10-03',to:'2027-01-04'};
function fixture(data,cap=137,modify=p=>p) {
 const calls=[];
 const client={from(table){assert.equal(table,'op_todos');const q={};let start,end,signal;const filter=[],orders=[];
 q.select=(cols,opt)=>{assert.equal(cols,URGENT_TASK_COLUMNS);assert.deepEqual(opt,{count:'exact'});return q;};
 for(const op of ['eq','gte','lte'])q[op]=(...v)=>{filter.push([op,...v]);return q;};
 q.order=(...v)=>{orders.push(v);return q;};
 q.range=(a,b)=>{start=a;end=b;return q;};
 q.abortSignal=s=>{signal=s;return q;};
 q.then=(resolve,reject)=>Promise.resolve().then(()=>{
  signal.throwIfAborted();assert.deepEqual(filter,[['eq','assigned_to',assignee],['eq','status','open'],['gte','item_date',scope.from],['lte','item_date',scope.to]]);
  assert.deepEqual(orders,[['item_date'],['start_time',{nullsFirst:false}],['id']]);assert.equal(end-start+1,250);
  calls.push(start);return modify({data:data.slice(start,start+Math.min(cap,250)),count:data.length,error:null},start,signal);
 }).then(resolve,reject);return q;}};
 return {client,calls};
}
const run=(f,signal=new AbortController().signal)=>readUrgentSchedule(f.client,scope.assignee,scope.from,scope.to,signal);
test('1,001 open tasks preserve the only due-today task with provider caps 137 and 1000',async()=>{
 for(const cap of [137,1000]){
  const f=fixture(rows,cap);const result=await run(f);
  const urgency=getScheduleUrgency(result,new Date(today+'T09:55:00Z'),new Date('2027-01-04T23:59:59.999Z'));
  assert.equal(urgency.overdue.length,1000);assert.deepEqual(urgency.dueToday.map(x=>x.id),['001001']);
  assert.equal(result.length,1001);assert.deepEqual(f.calls,cap===137?[0,137,274,411,548,685,822,959]:[0,250,500,750,1000]);
  assert.deepEqual(Object.keys(result[0]),['id','title','date','startTime','endTime','status']);
 }
});
test('count drift, missing rows, duplicates, changed order and scope mismatches fail closed, retry restores full list',async()=>{
 for(const change of [
 (p,o)=>o?{...p,count:1002}:p,
 (p,o)=>o?{...p,data:[]}:p,
 (p,o)=>o?{...p,data:[rows[136],...p.data.slice(1)]}:p,
 (p,o)=>o?{...p,data:p.data.reverse()}:p,
 (p,o)=>o?{...p,data:[{...p.data[0],assigned_to:'other'},...p.data.slice(1)]}:p,
 (p,o)=>o?{...p,data:[{...p.data[0],status:'done'},...p.data.slice(1)]}:p,
 (p,o)=>o?{...p,error:{message:'interrupted'}}:p,
 ])await assert.rejects(run(fixture(rows,137,change)),/verified|completely|verify/);
 assert.equal((await run(fixture(rows))).length,1001);
 assert.deepEqual(await run(fixture([])),[]);
});
test('abort before next page and stable NULLS LAST order',async()=>{
 const c=new AbortController(),f=fixture(rows,137,p=>{c.abort();return p;});
 await assert.rejects(run(f,c.signal),{name:'AbortError'});assert.deepEqual(f.calls,[0]);
 const times=[{...mk(1),start_time:'10:00:00.123456'}, {...mk(2),start_time:'10:00:01'}, {...mk(3),start_time:null}];
 assert.equal((await run(fixture(times,1))).length,3);
});
test('only active allowed identity and assignee scopes can open exact detail; changed slot or closed task blocks edit',()=>{
 assert.equal(urgentTaskScope('staff','agent','other',true),null);
 assert.equal(urgentTaskScope('staff','agent','staff',false),null);
 assert.notEqual(urgentTaskScope('manager','manager','staff',true),urgentTaskScope('staff','agent','staff',true));
 const task={id:'001001',title:'Fixture 1001',date:today,startTime:'10:00',endTime:'11:00',status:'open'};
 const row=mk(1001,today);
 assert.equal(urgentTaskState(task,assignee,row),'ready');
 assert.equal(urgentTaskState(task,assignee,{...row,status:'done'}),'changed');
 assert.equal(urgentTaskState(task,assignee,{...row,item_date:'2027-01-02'}),'changed');
 assert.equal(urgentTaskState(task,assignee,{...row,assigned_to:'other'}),'unavailable');
 assert.equal(urgentTaskState(task,assignee,null),'unavailable');
});
